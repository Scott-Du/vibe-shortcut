"""Force virtual displays (independent VDD / UU super screen) to really run at 300%.

After a display is added or switched, Windows brings a virtual display up at 175%
while its stored scale still says 300%. Picking 300% again is then a no-op, so this
does what works by hand: step one notch away and back, right after the change.
Physical displays are never touched.
"""
import ctypes as C
from ctypes import wintypes as W
import logging, struct, sys, time
from logging.handlers import RotatingFileHandler
from pathlib import Path

u = C.WinDLL('user32', use_last_error=True)
shcore = C.WinDLL('shcore')
u.SetProcessDpiAwarenessContext(C.c_void_p(-4))  # per-monitor v2: read real DPI

TARGET = 300
SCALES = [100, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500]
POLL = 0.05                      # seconds between topology checks
# Re-check times after a topology change. UU resets the scale once more about
# 0.7-1.1 s after creating its screen, so watch every poll for the first 2.5 s.
CHECKS = tuple(round(i * POLL, 2) for i in range(int(2.5 / POLL))) + (4, 7)
CLONE_CHECKS = (2.5, 3, 4, 7)    # a clone that outlives UU's transient one gets fixed too
MAX_FIXES = 3                    # per display, per topology change
OBSERVE = '--observe' in sys.argv  # log topology only, change nothing
QDC_ONLY_ACTIVE = 2
INVALID = 0xFFFFFFFF


def check(rc):
    if rc:
        raise OSError(rc, C.FormatError(rc))


def query():
    for _ in range(4):
        n, m = W.UINT(), W.UINT()
        check(u.GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE, C.byref(n), C.byref(m)))
        pb, mb = C.create_string_buffer(72 * n.value), C.create_string_buffer(64 * m.value)
        rc = u.QueryDisplayConfig(QDC_ONLY_ACTIVE, C.byref(n), pb, C.byref(m), mb, None)
        if rc == 122:
            continue
        check(rc)
        return pb.raw[:72 * n.value], mb.raw[:64 * m.value], n.value
    raise OSError('unstable display list')


def info(kind, size, ident, tail=b''):
    b = C.create_string_buffer(struct.pack('<iI', kind, size) + ident + tail, size)
    check(u.DisplayConfigGetDeviceInfo(b))
    return b.raw


def utf(buf):
    return buf.decode('utf-16-le').split('\0', 1)[0]


def monitor_id(p):
    parts = utf(info(2, 420, p[20:32])[164:420]).upper().split('#')
    return parts[1] if len(parts) > 1 else '?'


def gdi_name(p):
    return utf(info(1, 84, p[:12])[20:84])


def physical(p):
    adapter = utf(info(4, 276, p[20:28] + bytes(4))[20:276]).upper()
    tech = struct.unpack_from('<I', p, 36)[0]
    return adapter.startswith('\\\\?\\PCI#') and tech not in (15, 16, 17)


def get_rel(p):
    # On this Windows build curScaleRel comes back as a constant junk value (1234568),
    # so only min/max are used. min is always 100%, so recommended index = -min.
    mn, _, mx = struct.unpack_from('<iii', info(-3, 32, p[:12]), 20)
    return mn, mx


def rel_for(p, scale):
    mn, mx = get_rel(p)
    return max(mn, min(mx, SCALES.index(scale) + mn))


def set_rel(p, rel):
    b = C.create_string_buffer(struct.pack('<iI', -4, 24) + p[:12] + struct.pack('<i', rel), 24)
    check(u.DisplayConfigSetDeviceInfo(b))


def effective():
    """GDI device name -> effective scale in percent (GetDpiForMonitor).

    Do not use GetScaleFactorForMonitor here: at 14:33 it stayed at 175 for 40 s
    while the phone really showed 300%, matching GetDpiForMonitor.
    """
    out = {}
    cb = C.WINFUNCTYPE(W.BOOL, W.HMONITOR, W.HDC, C.c_void_p, W.LPARAM)

    @cb
    def each(h, dc, rect, param):
        b = C.create_string_buffer(104)
        struct.pack_into('<I', b, 0, 104)
        if u.GetMonitorInfoW(C.c_void_p(h), b):
            x, y = W.UINT(), W.UINT()
            if shcore.GetDpiForMonitor(C.c_void_p(h), 0, C.byref(x), C.byref(y)) == 0:
                out[utf(b.raw[40:104])] = round(x.value * 100 / 96)
        return True

    u.EnumDisplayMonitors(None, None, each, 0)
    return out


def describe(p):
    try:
        mn, mx = get_rel(p)
        rel = f'rec={SCALES[-mn] if -mn < len(SCALES) else "?"}% range=[{mn},{mx}]'
    except OSError as e:
        rel = f'rel=ERR{e.args[0]}'
    name = gdi_name(p)
    return f'{monitor_id(p)} {"phys" if physical(p) else "virt"} {name} eff={effective().get(name)}% {rel}'


def wait_eff(name, want_change_from=None, want=None, limit=1.0):
    t0 = time.monotonic()
    while True:
        e = effective().get(name)
        if want is not None and e == want:
            return e
        if want_change_from is not None and e != want_change_from:
            return e
        if time.monotonic() - t0 > limit:
            return e
        time.sleep(0.02)


def fix(p, log, t_change):
    name, mid = gdi_name(p), monitor_id(p)
    mn, mx = get_rel(p)
    want = rel_for(p, TARGET)
    eff = effective().get(name)
    ms = lambda: f'+{(time.monotonic() - t_change) * 1000:.0f}ms'
    log.info('%s %s found eff=%s%% rec=%s%% range=[%d,%d] want rel=%d %s',
             mid, name, eff, SCALES[-mn], mn, mx, want, ms())
    if eff == TARGET:
        return True
    # Try a direct set first: no intermediate 250% frame if it takes.
    set_rel(p, want)
    e0 = wait_eff(name, want=TARGET, limit=0.15)
    if e0 == TARGET:
        log.info('%s direct rel %d eff %s->%s %s', mid, want, eff, e0, ms())
        return True
    # Stored value may already be 300%, making a plain set a no-op: step away and back.
    alt = want - 1 if want - 1 >= mn else want + 1
    set_rel(p, alt)
    e1 = wait_eff(name, want_change_from=eff, limit=0.5)
    set_rel(p, want)
    e2 = wait_eff(name, want=TARGET, limit=1.0)
    log.info('%s kick rel %d->%d eff %s->%s->%s %s', mid, alt, want, eff, e1, e2, ms())
    return e2 == TARGET


def run():
    log = logging.getLogger('VddDpi')
    log.setLevel(logging.INFO)
    h = RotatingFileHandler(Path(__file__).with_name('dpi_fix.log'), maxBytes=256000,
                            backupCount=1, encoding='utf-8')
    h.setFormatter(logging.Formatter('%(asctime)s %(message)s'))
    log.addHandler(h)
    log.info('Started target=%d%%%s', TARGET, ' OBSERVE ONLY' if OBSERVE else '')
    last_raw, t_change, pending, fixes, last_err = None, 0.0, [], {}, None
    while True:
        try:
            pb, mb, n = query()
            raw = pb + mb
            now = time.monotonic()
            if raw != last_raw:
                last_raw, t_change = raw, now
                pending, fixes = list(CHECKS), {}
                paths = [pb[72 * i:72 * i + 72] for i in range(n)]
                log.info('Topology: %s', ' | '.join(describe(p) for p in paths))
                if len({p[:12] for p in paths}) < len(paths):
                    # UU briefly clones its screen ~7 s and ~19 s after creating it (about 1.4 s).
                    # Fixing inside that clone only adds a second bounce; wait it out.
                    pending = [t for t in CLONE_CHECKS]
                    log.info('Clone topology: waiting %.1fs before fixing', CLONE_CHECKS[0])
            if pending and not OBSERVE and now - t_change >= pending[0]:
                pending.pop(0)
                paths = [pb[72 * i:72 * i + 72] for i in range(n)]
                eff = effective()
                for p in paths:
                    if physical(p):
                        continue
                    key, cur = p[:12], eff.get(gdi_name(p))
                    if cur is None:
                        pending.insert(0, now - t_change + 0.1)  # not enumerated yet
                        continue
                    if cur != TARGET and fixes.get(key, 0) < MAX_FIXES:
                        fixes[key] = fixes.get(key, 0) + 1
                        fix(p, log, t_change)
            last_err = None
        except Exception as exc:
            err = repr(exc)
            if err != last_err:
                log.warning('%s', err)
            last_err = err
            last_raw = None
        time.sleep(POLL)


if __name__ == '__main__':
    if '--status' in sys.argv:
        pb, mb, n = query()
        for i in range(n):
            print(describe(pb[72 * i:72 * i + 72]))
    else:
        run()
