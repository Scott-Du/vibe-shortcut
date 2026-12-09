import ctypes as C
from ctypes import wintypes as W
import struct, time
u=C.WinDLL('user32',use_last_error=True)
u.SetProcessDpiAwarenessContext(C.c_void_p(-4))
def check(rc):
    if rc: raise OSError(rc,C.FormatError(rc))
def layout(flags):
    for _ in range(4):
        n,m,top=W.UINT(), W.UINT(),W.UINT()
        check(u.GetDisplayConfigBufferSizes(flags,C.byref(n),C.byref(m)))
        paths,modes=C.create_string_buffer(72*n.value),C.create_string_buffer(64*m.value)
        rc=u.QueryDisplayConfig(flags,C.byref(n),paths,C.byref(m),modes,C.byref(top) if flags==4 else None)
        if rc==122: continue
        check(rc)
        return [paths.raw[72*i:72*(i+1)] for i in range(n.value)], [modes.raw[64*i:64*(i+1)] for i in range(m.value)]
    raise OSError('unstable display list')
def packet(kind,size,ident):
    b=C.create_string_buffer(struct.pack('<II',kind,size)+ident,size)
    check(u.DisplayConfigGetDeviceInfo(b))
    return b.raw
def utf(buf):
    return buf.decode('utf-16-le').split('\0',1)[0]
def target(p):
    return utf(packet(2,420,p[20:32])[164:420]).upper()
def source(p):
    return utf(packet(1,84,p[:12])[20:])
def mode_index(p,offset):
    return struct.unpack_from('<I',p,offset)[0]
def gdis():
    devices={}
    cb=C.WINFUNCTYPE(W.BOOL,W.HMONITOR,W.HDC,C.c_void_p,W.LPARAM)
    @cb
    def read(h,dc,rect,param):
        b=C.create_string_buffer(104)
        struct.pack_into('<I',b,0,104)
        if u.GetMonitorInfoW(C.c_void_p(h),b):
            dpi=W.INT()
            rc=C.windll.shcore.GetScaleFactorForMonitor(C.c_void_p(h),C.byref(dpi))
            devices[utf(b.raw[40:104])]=(struct.unpack_from('<iiii',b.raw,4),dpi.value if rc==0 else None)
        return True
    u.EnumDisplayMonitors(None,None,read,0)
    return devices
def show():
    screens=gdis()
    for k in (2,4):
        pp,mm=layout(k)
        print('Active' if k==2 else 'Saved', [(target(p).split('#')[1],source(p),struct.unpack_from('<IIiii',mm[mode_index(p,12)],16),screens.get(source(p))) for p in pp])
import ctypes as C
from ctypes import wintypes as W
import struct
kernel=C.WinDLL('kernel32',use_last_error=True)
ip=C.WinDLL('iphlpapi')
SERVER='GameViewerServer.exe'
class Entry(C.Structure):
    _fields_=[('size',W.DWORD),('usage',W.DWORD),('pid',W.DWORD),('heap',C.c_size_t),('module',W.DWORD),('threads',W.DWORD),('parent',W.DWORD),('priority',W.LONG),('flags',W.DWORD),('name',W.WCHAR*260)]
kernel.CreateToolhelp32Snapshot.restype=W.HANDLE
kernel.CloseHandle.argtypes=[W.HANDLE]
kernel.Process32FirstW.argtypes=[W.HANDLE,C.POINTER(Entry)]
kernel.Process32NextW.argtypes=kernel.Process32FirstW.argtypes
def servers():
    h=kernel.CreateToolhelp32Snapshot(2,0)
    if h==C.c_void_p(-1).value: raise C.WinError(C.get_last_error())
    result=set()
    try:
        e=Entry(); e.size=C.sizeof(e)
        call=kernel.Process32FirstW
        while call(h,C.byref(e)):
            if e.name.casefold()==SERVER.casefold(): result.add(e.pid)
            call=kernel.Process32NextW
        if C.get_last_error()!=18: raise C.WinError(C.get_last_error())
    finally:
        kernel.CloseHandle(h)
    return result
def socket_counts(pids):
    tcp=udp=0
    for family in (2,23):
        for is_tcp in (True,False):
            fn=ip.GetExtendedTcpTable if is_tcp else ip.GetExtendedUdpTable
            size=W.DWORD()
            tclass=5 if is_tcp else 1
            buf=None
            for _ in range(4):
                rc=fn(buf,C.byref(size),False,family,tclass,0)
                if rc!=122: break
                buf=C.create_string_buffer(size.value)
            if rc: raise OSError(rc,C.FormatError(rc))
            if buf is None: raise OSError('no connection table')
            if is_tcp:
                stride,pid_offset,state_offset=(24,20,0) if family==2 else (56,52,48)
            else:
                stride,pid_offset=(12,8) if family==2 else (28,24)
            total=struct.unpack_from('<I',buf)[0]
            if total*stride+4>len(buf): raise ValueError('invalid connection table')
            for i in range(total):
                pos=4+i*stride
                pid=struct.unpack_from('<I',buf,pos+pid_offset)[0]
                if pid in pids:
                    if not is_tcp: udp+=1
                    elif struct.unpack_from('<I',buf,pos+state_offset)[0] in (3,4,5): tcp+=1
    return tcp,udp
VDD_ID = 'MTT1337'
INVALID = 0xffffffff

def monitor_id(path):
    parts = target(path).split('#')
    return parts[1] if len(parts) > 1 else ''

def physical(path):
    # Match targets on a physical PCI graphics adapter, including this Intel eDP/HDMI pair.
    adapter = utf(packet(4, 276, path[20:28] + bytes(4))[20:]).upper()
    return adapter.startswith('\\\\?\\PCI#') and mode_index(path, 36) not in (15, 16, 17)

def rectangle(path, modes):
    index = mode_index(path, 12)
    if index == INVALID:
        raise ValueError('active desktop geometry unavailable')
    w, h, _, x, y = struct.unpack_from('<IIIii', modes[index], 16)
    return x, y, x + w, y + h

def compact(paths, modes):
    used, new_modes, new_paths = {}, [], []
    for p in paths:
        row = bytearray(p)
        for offset in (12, 32):
            old = mode_index(p, offset)
            if old == INVALID:
                continue
            if old not in used:
                used[old] = len(new_modes)
                new_modes.append(bytearray(modes[old]))
            struct.pack_into('<I', row, offset, used[old])
        new_paths.append(row)
    return new_paths, new_modes

def local_layout(paths, modes):
    keep = [p for p in paths if monitor_id(p) != VDD_ID]
    if len(keep) == len(paths) or not any(physical(p) for p in keep):
        return None
    rows, selected = compact(keep, modes)
    origins = [rectangle(p, selected)[:2] for p in rows]
    if (0, 0) not in origins:
        # If the removed screen was primary, translate the surviving layout as a unit.
        dx, dy = origins[0]
        for m in selected:
            if mode_index(m, 0) == 1:
                x, y = struct.unpack_from('<ii', m, 28)
                struct.pack_into('<ii', m, 28, x-dx, y-dy)
    return rows, selected

def remote_layout(paths, modes):
    # If Windows or UU already activated a remote screen, leave it in control.
    if not paths or not all(physical(p) for p in paths):
        return None
    active_sources = {p[:12] for p in paths}
    possible = [p for p in layout(1)[0] if mode_index(p, 60)
                and p[:12] not in active_sources and monitor_id(p) == VDD_ID]
    if not possible:
        return None
    row = bytearray(possible[0])
    rows, selected = compact(paths, modes)
    right = max(rectangle(p, selected)[2] for p in rows)
    top = next(rectangle(p, selected)[1] for p in rows if rectangle(p, selected)[2] == right)
    preferred = packet(3, 80, row[20:32])
    w, h = struct.unpack_from('<II', preferred, 20)
    if not w or not h:
        raise ValueError('missing virtual monitor preferred mode')
    sm = bytearray(64)
    struct.pack_into('<II', sm, 0, 1, mode_index(row, 8))
    sm[8:16] = row[:8]
    struct.pack_into('<IIIii', sm, 16, w, h, 4, right, top)
    struct.pack_into('<I', row, 12, len(selected))
    struct.pack_into('<I', row, 32, INVALID)
    struct.pack_into('<I', row, 68, 1)
    selected.append(sm)
    rows.append(row)
    return rows, selected

def send(plan, flags):
    paths, modes = plan
    pp = C.create_string_buffer(b''.join(paths))
    mm = C.create_string_buffer(b''.join(modes))
    check(u.SetDisplayConfig(len(paths), pp, len(modes), mm, flags | 0x20))

def signature(paths, modes):
    # Geometry, target and source identity, primary, refresh and timing matter between validate and apply.
    return tuple((p, modes[mode_index(p,12)], modes[mode_index(p,32)] if mode_index(p,32)!=INVALID else None) for p in paths)
import json
import logging
import os
import subprocess
import sys
from logging.handlers import RotatingFileHandler
from pathlib import Path

CLI = Path(os.environ['ProgramFiles']) / 'NetEase' / 'GameViewer' / 'bin' / 'uuyc-cli.exe'
POLL_SECONDS = 3
IDLE_SECONDS = 24

def uu_reports_idle():
    # This build exposes a connection list, but not every release lists incoming sessions.
    # Require an idle server transport as an additional condition before removing anything.
    try:
        run = subprocess.run([str(CLI), 'device', 'status', '--json'], capture_output=True,
                             timeout=3, creationflags=subprocess.CREATE_NO_WINDOW)
        data = json.loads(run.stdout.decode('utf-8-sig'))
        result = data['data']
        if run.returncode or data['success'] is not True:
            return False
        return result['hasActiveConnections'] is False and result['total'] == 0 and result['connections'] == []
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired):
        return False

def transport():
    pids = servers()
    tcp, udp = socket_counts(pids) if pids else (0,0)
    # Previous observed incoming video on this PC opened multiple TCP and UDP channels.
    if tcp >= 3 and udp >= 3:
        return 'stream'
    if tcp <= 1 and udp <= 1:
        return 'quiet'
    return 'unknown'

def safe_to_change(action):
    state = transport()
    if action == 'offer':
        return state == 'stream'
    return state == 'quiet' and (not servers() or uu_reports_idle())

def change(action, expected):
    if not safe_to_change(action):
        return False
    current = layout(2)
    if signature(*current) != expected:
        return False
    plan = remote_layout(*current) if action == 'offer' else local_layout(*current)
    if plan is None:
        return False
    send(plan, 0x40)  # SDC_VALIDATE, exact physical modes
    if not safe_to_change(action) or signature(*layout(2)) != expected:
        return False
    # Save the local layout. Adding the remote screen is temporary.
    send(plan, 0x80 if action == 'offer' else 0x80 | 0x200)
    return True

def watch():
    log = logging.getLogger('UUDisplay')
    log.setLevel(logging.INFO)
    handler = RotatingFileHandler(Path(__file__).with_name('display.log'), maxBytes=128000,
                                  backupCount=1, encoding='utf-8')
    handler.setFormatter(logging.Formatter('%(asctime)s %(message)s'))
    log.addHandler(handler)
    log.info('Started')
    previous, since, offered, next_attempt = None, 0.0, False, 0.0
    previous_error = None
    while True:
        try:
            now = time.monotonic()
            paths, modes = layout(2)
            ids = tuple(monitor_id(p) for p in paths)
            state = transport()
            sample = (ids, state)
            if previous != sample:
                previous, since = sample, now
                log.info('Displays=%s UU transport=%s', ','.join(ids), state)
            age = now - since
            action = None
            if state == 'quiet' and age >= IDLE_SECONDS:
                offered = False
                if VDD_ID in ids and any(physical(p) for p in paths):
                    action = 'retract'
            elif state == 'stream':
                if VDD_ID in ids:
                    offered = True
                elif not offered and age >= 3 and paths and all(physical(p) for p in paths):
                    action = 'offer'
            if action and now >= next_attempt:
                next_attempt = now + 12
                if change(action, signature(paths,modes)):
                    offered = action == 'offer'
                    log.info('Applied %s, live targets=%s', action, ','.join(monitor_id(p) for p in layout(2)[0]))
            previous_error = None
        except Exception as exc:
            # Log state changes once; console lock, login and hotplug can temporarily invalidate a query.
            err = repr(exc)
            if err != previous_error:
                log.warning('%s', err)
            previous_error = err
            previous, since = None, 0.0
            next_attempt = time.monotonic()+12
        time.sleep(POLL_SECONDS)

if __name__ == '__main__':
    if '--status' in sys.argv:
        show()
        print('UU transport', transport(), 'UU reports idle', uu_reports_idle())
    else:
        watch()
