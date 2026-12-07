import asyncio
import base64
import hashlib
import json
import os
import socket
import struct

HOST = os.environ.get("AROHA_WS_HOST", "0.0.0.0")
PORT = int(os.environ.get("AROHA_WS_PORT", "8765"))
GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"


async def run_stdlib_relay():
    clients = set()

    async def send_frame(writer, payload_bytes: bytes):
        length = len(payload_bytes)
        header = bytearray([0x81])
        if length < 126:
            header.append(length)
        elif length < 65536:
            header.append(126)
            header.extend(struct.pack("!H", length))
        else:
            header.append(127)
            header.extend(struct.pack("!Q", length))
        writer.write(bytes(header) + payload_bytes)
        await writer.drain()

    async def recv_exact(reader, n: int):
        buf = bytearray()
        while len(buf) < n:
            chunk = await reader.read(n - len(buf))
            if not chunk:
                return None
            buf.extend(chunk)
        return bytes(buf)

    async def handle_client(reader: asyncio.StreamReader, writer: asyncio.StreamWriter):
        peer = writer.get_extra_info("peername")
        try:
            req = await reader.readuntil(b"\r\n\r\n")
        except Exception:
            writer.close()
            return

        headers = {}
        for line in req.decode("utf-8", errors="ignore").split("\r\n")[1:]:
            if ":" in line:
                k, v = line.split(":", 1)
                headers[k.strip().lower()] = v.strip()

        key = headers.get("sec-websocket-key")
        if not key:
            writer.write(b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n")
            await writer.drain()
            writer.close()
            return

        accept = base64.b64encode(hashlib.sha1((key + GUID).encode("ascii")).digest()).decode("ascii")
        handshake = (
            "HTTP/1.1 101 Switching Protocols\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Accept: {accept}\r\n\r\n"
        ).encode("ascii")
        writer.write(handshake)
        await writer.drain()

        clients.add(writer)
        print(f"[ws_relay] connected {peer} (total={len(clients)})", flush=True)

        try:
            while True:
                hdr = await recv_exact(reader, 2)
                if not hdr:
                    break
                b1, b2 = hdr[0], hdr[1]
                opcode = b1 & 0x0F
                masked = bool(b2 & 0x80)
                length = b2 & 0x7F

                if length == 126:
                    ext = await recv_exact(reader, 2)
                    if not ext:
                        break
                    length = struct.unpack("!H", ext)[0]
                elif length == 127:
                    ext = await recv_exact(reader, 8)
                    if not ext:
                        break
                    length = struct.unpack("!Q", ext)[0]

                mask_key = await recv_exact(reader, 4) if masked else b""
                if masked and not mask_key:
                    break

                payload = await recv_exact(reader, length) if length > 0 else b""
                if payload is None:
                    break

                if masked and length > 0:
                    payload = bytes(payload[i] ^ mask_key[i % 4] for i in range(length))

                if opcode == 0x8:
                    break
                elif opcode == 0x9:
                    pong = bytearray([0x8A, len(payload)]) + bytearray(payload)
                    writer.write(bytes(pong))
                    await writer.drain()
                elif opcode in (0x1, 0x2):
                    dead = []
                    for c in list(clients):
                        if c is writer:
                            continue
                        try:
                            await send_frame(c, payload)
                        except Exception:
                            dead.append(c)
                    for d in dead:
                        clients.discard(d)
        except Exception:
            pass
        finally:
            clients.discard(writer)
            try:
                writer.close()
                await writer.wait_closed()
            except Exception:
                pass
            print(f"[ws_relay] disconnected {peer} (total={len(clients)})", flush=True)

    server = await asyncio.start_server(handle_client, HOST, PORT, reuse_address=True)
    print(f"[ws_relay] listening on ws://{HOST}:{PORT} (stdlib mode)", flush=True)
    async with server:
        await server.serve_forever()


async def main():
    try:
        import websockets  # type: ignore

        peers = set()

        async def ws_handler(websocket):
            peers.add(websocket)
            try:
                async for message in websocket:
                    dead = []
                    for p in list(peers):
                        if p is websocket:
                            continue
                        try:
                            await p.send(message)
                        except Exception:
                            dead.append(p)
                    for d in dead:
                        peers.discard(d)
            finally:
                peers.discard(websocket)

        print(f"[ws_relay] listening on ws://{HOST}:{PORT} (websockets mode)", flush=True)
        async with websockets.serve(ws_handler, HOST, PORT):
            await asyncio.Future()
    except ImportError:
        await run_stdlib_relay()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass