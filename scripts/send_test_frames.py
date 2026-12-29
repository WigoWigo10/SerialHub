"""Send binary test frames to one end of a virtual serial pair.

Frames follow the example profile printed by --profile:
  AA 55 | length (1 byte, whole frame) | type | temp (int16 BE, x0.1 degC) | CRC-16/MODBUS over bytes 2..5
Every 5th frame is corrupted and garbage bytes are sent between some frames,
so the SerialHub "Frames" panel shows resync and bad-checksum counters.

Use only a port explicitly meant for tests (e.g. com0com CNCA0, with SerialHub
listening on CNCB0). Requires pyserial==3.5.

  python scripts/send_test_frames.py --profile
  python scripts/send_test_frames.py --port CNCA0 --count 50 --interval 0.2
"""

import argparse
import json
import math
import sys
import time

PROFILE = {
    "name": "teste",
    "mode": "length",
    "start": "AA 55",
    "end": "",
    "length": 8,
    "lengthOffset": 2,
    "lengthSize": 1,
    "lengthLittleEndian": False,
    "lengthAdjust": 0,
    "maxLength": 64,
    "checksum": {"algorithm": "crc16-modbus", "swap": False},
    "checksumFrom": 2,
    "fields": [
        {"name": "tipo", "offset": 3, "type": "u8", "size": 1, "littleEndian": False, "scale": 1, "add": 0, "unit": ""},
        {"name": "temp", "offset": 4, "type": "i16", "size": 2, "littleEndian": False, "scale": 0.1, "add": 0, "unit": "°C"},
    ],
}

REFUSED = {"COM3"}  # Intel AMT SOL on the development machine: never a test port.


def crc16_modbus(data: bytes) -> int:
    crc = 0xFFFF
    for byte in data:
        crc ^= byte
        for _ in range(8):
            crc = (crc >> 1) ^ 0xA001 if crc & 1 else crc >> 1
    return crc


def frame(kind: int, tenths: int) -> bytes:
    body = bytes([8, kind]) + (tenths & 0xFFFF).to_bytes(2, "big")
    crc = crc16_modbus(body)
    return b"\xAA\x55" + body + bytes([crc & 0xFF, crc >> 8])  # Modbus: low byte first


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--port", help="test port to write, e.g. CNCA0")
    parser.add_argument("--baud", type=int, default=115200)
    parser.add_argument("--count", type=int, default=50)
    parser.add_argument("--interval", type=float, default=0.2, help="seconds between frames")
    parser.add_argument("--profile", action="store_true", help="print the profile JSON to import in SerialHub and exit")
    args = parser.parse_args()
    if args.profile:
        # UTF-8 regardless of the console code page, so the JSON imports as is.
        sys.stdout.reconfigure(encoding="utf-8")
        print(json.dumps(PROFILE, ensure_ascii=False, indent=2))
        return 0
    if not args.port:
        parser.error("--port is required (an explicit test port)")
    if args.port.upper() in REFUSED:
        parser.error(f"{args.port} is not a test port")
    import serial  # pyserial

    # Windows opens names such as CNCA0 only through the device namespace.
    device = args.port if not sys.platform.startswith("win") or args.port.upper().startswith("COM") or args.port.startswith("\\\\") else f"\\\\.\\{args.port}"
    good = bad = garbage = 0
    with serial.Serial(device, args.baud, timeout=1, write_timeout=2) as port:
        for index in range(args.count):
            data = bytearray(frame(1, round(235 + 50 * math.sin(index / 5))))
            if index % 5 == 4:
                data[5] ^= 0xFF
                bad += 1
            else:
                good += 1
            if index % 7 == 3:
                data = bytearray(b"\x00\x13\xAA") + data
                garbage += 3
            # Split the frame across two writes, as a real device may.
            port.write(data[:3])
            port.flush()
            time.sleep(0.01)
            port.write(data[3:])
            port.flush()
            time.sleep(args.interval)
    print(f"sent {good} good frames, {bad} corrupted, {garbage} garbage bytes to {args.port}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
