"""Keep UU's super screen for this phone at 1464x1352.

Windows always brings UU's virtual screen up at the system scale (175%), so instead of
changing the scale we pick a resolution where 175% gives the same UI size as
2504x2312 at 300% (1464/1.75 ~ 2504/3). The phone app only offers fixed sizes,
so the value lives in UU's per-device config on this PC. If something rewrites it
(the phone's resolution menu, a UU update), put it back while UU is idle.
"""
import ctypes as C
import logging, struct
from ctypes import wintypes as W
from logging.handlers import RotatingFileHandler
from pathlib import Path

HERE = Path(__file__).resolve().parent
INI = Path(r'C:\Program Files\NetEase\GameViewer\config\server\<device-id>.ini')
SECTION = 'super_screen'
WANT = {'width': '1464', 'height': '1352', 'resolution_type': '4', 'dpi_1464_1352': '175'}
SERVER = 'gameviewerserver.exe'

kernel = C.WinDLL('kernel32', use_last_error=True)
iphlp = C.WinDLL('iphlpapi')


class Entry(C.Structure):
    _fields_ = [('size', W.DWORD), ('usage', W.DWORD), ('pid', W.DWORD), ('heap', C.c_size_t),
                ('module', W.DWORD), ('threads', W.DWORD), ('parent', W.DWORD),
                ('priority', W.LONG), ('flags', W.DWORD), ('name', W.WCHAR * 260)]


kernel.CreateToolhelp32Snapshot.restype = W.HANDLE
kernel.CloseHandle.argtypes = [W.HANDLE]
kernel.Process32FirstW.argtypes = [W.HANDLE, C.POINTER(Entry)]
kernel.Process32NextW.argtypes = kernel.Process32FirstW.argtypes


def server_pids():
    h = kernel.CreateToolhelp32Snapshot(2, 0)
    if h == C.c_void_p(-1).value:
        raise C.WinError(C.get_last_error())
    pids = set()
    try:
        e = Entry()
        e.size = C.sizeof(e)
        call = kernel.Process32FirstW
        while call(h, C.byref(e)):
            if e.name.casefold() == SERVER:
                pids.add(e.pid)
            call = kernel.Process32NextW
    finally:
        kernel.CloseHandle(h)
    return pids


def socket_counts(pids):
    """Established TCP and bound UDP sockets owned by GameViewerServer (IPv4 + IPv6)."""
    tcp = udp = 0
    for family in (2, 23):
        for is_tcp in (True, False):
            fn = iphlp.GetExtendedTcpTable if is_tcp else iphlp.GetExtendedUdpTable
            size, buf = W.DWORD(), None
            for _ in range(4):
                rc = fn(buf, C.byref(size), False, family, 5 if is_tcp else 1, 0)
                if rc != 122:  # ERROR_INSUFFICIENT_BUFFER
                    break
                buf = C.create_string_buffer(size.value)
            if rc or buf is None:
                raise OSError(rc, 'connection table')
            if is_tcp:
                stride, pid_off, state_off = (24, 20, 0) if family == 2 else (56, 52, 48)
            else:
                stride, pid_off = (12, 8) if family == 2 else (28, 24)
            total = struct.unpack_from('<I', buf)[0]
            if total * stride + 4 > len(buf):
                raise ValueError('invalid connection table')
            for i in range(total):
                pos = 4 + i * stride
                if struct.unpack_from('<I', buf, pos + pid_off)[0] in pids:
                    if not is_tcp:
                        udp += 1
                    elif struct.unpack_from('<I', buf, pos + state_off)[0] in (3, 4, 5):
                        tcp += 1
    return tcp, udp


def uu_streaming():
    """Only a quiet GameViewerServer (at most one TCP and one UDP socket) counts as idle."""
    try:
        pids = server_pids()
        tcp, udp = socket_counts(pids) if pids else (0, 0)
        return not (tcp <= 1 and udp <= 1)
    except Exception:
        return True  # cannot tell: do not touch the file


def pin(text):
    nl = '\r\n' if '\r\n' in text else '\n'
    lines = text.splitlines()
    try:
        start = next(i for i, l in enumerate(lines) if l.strip() == f'[{SECTION}]')
    except StopIteration:
        lines += [f'[{SECTION}]'] + [f'{k}={v}' for k, v in WANT.items()]
        return nl.join(lines) + nl, list(WANT)
    end = next((i for i in range(start + 1, len(lines)) if lines[i].startswith('[')), len(lines))
    changed, seen = [], set()
    for i in range(start + 1, end):
        key, sep, val = lines[i].partition('=')
        if sep and key in WANT:
            seen.add(key)
            if val != WANT[key]:
                lines[i] = f'{key}={WANT[key]}'
                changed.append(f'{key}:{val}->{WANT[key]}')
    missing = [f'{k}={v}' for k, v in WANT.items() if k not in seen]
    lines[end:end] = missing
    changed += [f'+{m}' for m in missing]
    return nl.join(lines) + nl, changed


def main():
    log = logging.getLogger('UUResPin')
    log.setLevel(logging.INFO)
    h = RotatingFileHandler(HERE / 'res_pin.log', maxBytes=64000, backupCount=1, encoding='utf-8')
    h.setFormatter(logging.Formatter('%(asctime)s %(message)s'))
    log.addHandler(h)
    try:
        raw = INI.read_bytes()
    except OSError as e:
        log.warning('cannot read %s: %r', INI, e)
        return
    bom = raw.startswith(b'\xef\xbb\xbf')
    text = raw.decode('utf-8-sig')
    new, changed = pin(text)
    if not changed:
        return
    if uu_streaming():
        log.info('needs %s, but UU is connected: will retry next run', changed)
        return
    INI.write_bytes((b'\xef\xbb\xbf' if bom else b'') + new.encode('utf-8'))
    log.info('restored %s', changed)


if __name__ == '__main__':
    main()
