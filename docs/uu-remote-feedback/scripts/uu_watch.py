import sys, time, struct, configparser, datetime
sys.path.insert(0, r'C:\Users\<user>\AppData\Local\UURemoteDisplay')
import display_guard as g  # read-only use: layout/gdis/transport

INI = r'C:\Program Files\NetEase\GameViewer\config\server\<device-id>.ini'
OUT = sys.argv[1]
DURATION = float(sys.argv[2]) if len(sys.argv) > 2 else 900

def super_open():
    try:
        c = configparser.RawConfigParser(strict=False)
        c.read(INI, encoding='utf-8-sig')
        return c.get('super_screen', 'open', fallback='?')
    except Exception as e:
        return 'err'

def snap():
    paths, modes = g.layout(2)
    screens = g.gdis()
    rows = []
    for p in paths:
        mid = g.monitor_id(p)
        src = g.source(p)
        w, h, _, x, y = struct.unpack_from('<IIIii', modes[g.mode_index(p, 12)], 16)
        scale = (screens.get(src) or (None, None))[1]
        rows.append(f'{mid} {w}x{h}@{x},{y} {scale}%')
    return ' | '.join(rows), g.transport(), super_open()

def main():
    end = time.monotonic() + DURATION
    prev = None
    with open(OUT, 'a', encoding='utf-8', buffering=1) as f:
        f.write(f'--- start {datetime.datetime.now():%H:%M:%S}\n')
        while time.monotonic() < end:
            try:
                s = snap()
            except Exception as e:
                s = (f'ERR {e!r}', '', '')
            if s != prev:
                f.write(f'{datetime.datetime.now():%H:%M:%S.%f}'[:-3] + f'  {s[0]}  uu={s[1]} super_open={s[2]}\n')
                prev = s
            time.sleep(0.3)
        f.write(f'--- end {datetime.datetime.now():%H:%M:%S}\n')

main()
