#!/usr/bin/env python3
"""Send a 120000-byte picture to an Inkcard card over BLE (raw HCI, stdlib only).

Protocol (from btsnoop_hci_2.log - the real card F2:60:31:31:81:96).
Handle 5 is a small register connection (discovery + CCCD subscribe,
then hang up). Handle 7 carries the picture:
  1. LE Extended Create Connection with whitelist (card added type 0),
     filter_policy=1, own_addr_type=1 (random), phone params:
     scan 60/30 ms, interval 30-50 ms, latency 0, supervision 5 s, CE 0/0.
  2. Card sends ATT MTU Req (247); phone answers MTU Rsp (517).
  3. Phone updates the connection to 7.5 ms, discovers GATT, updates
     to 45 ms, sets data length to 247 and 2M/2M PHY, then writes
     CCCD 0x0010 = 01 00 (Write Request).
  4. Phone writes RX 0x000D = AC 00 00 CA (Write Request).
  5. Card notifies TX 0x000F = 91 00 01 04 01 90 02 58 00 F0 64 19 (12 B).
  6. Phone streams 500 x Write Command to RX 0x000D:
     AC 02 <seq:16-BE> <240 image bytes>, seq 0..499 (120000 bytes total).
  7. Card notifies TX 0x000F = 91 02 00 19 (done).

Sends the image connection that carries the 120000-byte picture
(phone recipe: MTU, discovery, 45 ms + DLE + 2M PHY, CCCD, START,
state, 500 chunks, done).

Requirements: Linux, hci adapter (hci0), MUST run as root (raw HCI).
No third-party libraries. Phone BT must be OFF. The adapter is always
taken over exclusively (needs: hciconfig hci0 down first), so the host
stack cannot kill the link mid-stream.

Example:
  sudo hciconfig hci0 down
  sudo python3 send_inkcard.py F2:60:31:31:81:96 imageB.icp
  sudo python3 send_inkcard.py F2:60:31:31:81:96
  sudo hciconfig hci0 up
"""
import argparse
import os
import select
import socket
import struct
import sys
import time

def log(*args, **kwargs):
    kwargs.setdefault("flush", True)
    print(*args, **kwargs)

CARD_ADDR_TYPE = 0  # phone whitelists/connects the card as type 0 (public)
CONNECT_TIMEOUT = 30.0  # seconds to wait for the card to connect


def random_static_addr():
    import random as _random
    b = bytearray(_random.getrandbits(8) for _ in range(6))
    b[0] |= 0xC0  # static random address: top two bits set
    return ":".join("%02X" % x for x in b)


def check_mac(s, what):
    parts = s.split(":")
    if len(parts) != 6:
        raise SystemExit("bad %s MAC: %s" % (what, s))
    try:
        raw = bytes(int(p, 16) for p in parts)
    except ValueError:
        raise SystemExit("bad %s MAC: %s" % (what, s))
    if any(len(p) != 2 for p in parts):
        raise SystemExit("bad %s MAC: %s" % (what, s))
    return raw
NUS_RX_HANDLE = 0x000D
NUS_TX_HANDLE = 0x000F
NUS_CCCD_HANDLE = 0x0010
CMD_START = bytes.fromhex("AC0000CA")
STATE_NTF = bytes.fromhex("910001040190025800F06419")
DONE_NTF = bytes.fromhex("91020019")
IMG_SIZE = 120000
CHUNKS = 500
CHUNK = 240
ATT_MTU_REPLY = 517
DATA_LENGTH_OCTETS = 247
DATA_LENGTH_TIME = 0x4290  # as sent by the phone (17040 us)

# HCI constants (levels/options must come from the socket module:
# SOL_HCI is 0 on Linux - a hardcoded 6 fails with ENOPROTOAVAIL).
BTPROTO_HCI = socket.BTPROTO_HCI
SOL_HCI = socket.SOL_HCI
HCI_FILTER = socket.HCI_FILTER
HCI_CHANNEL_USER = socket.HCI_CHANNEL_USER
HCI_COMMAND_PKT = 0x01
HCI_ACL_PKT = 0x02
HCI_EVENT_PKT = 0x04
EVT_CMD_COMPLETE = 0x0E
EVT_CMD_STATUS = 0x0F
EVT_NUM_COMPLETED = 0x13
EVT_DISCONNECT = 0x05
EVT_LE_META = 0x3E
LE_SUB_ENH_CONN_COMPLETE = 0x0A
OP_LE_SET_RANDOM_ADDR = 0x2005
OP_LE_ADD_WHITE_LIST = 0x2011
OP_LE_REMOVE_WHITE_LIST = 0x2012
OP_LE_CLEAR_WHITE_LIST = 0x2010
OP_LE_CREATE_CONN_CANCEL = 0x200E
OP_LE_SET_SCAN_ENABLE = 0x200C
OP_LE_CONN_UPDATE = 0x2013
OP_LE_SET_PHY = 0x2032
OP_LE_EXT_CREATE_CONN = 0x2043
OP_LE_CREATE_CONN = 0x200D
OP_LE_SET_DATA_LENGTH = 0x2022
OP_DISCONNECT = 0x0406


def mac_to_bytes(mac):
    parts = mac.split(":")
    if len(parts) != 6:
        raise ValueError("bad MAC: %r" % mac)
    b = bytes(int(p, 16) for p in parts)
    return b[::-1]  # HCI wants LSB first


def mac_to_str(le_bytes):
    return ":".join("%02X" % b for b in le_bytes[::-1])


def chunk_image(data):
    if len(data) != IMG_SIZE:
        raise ValueError("image must be exactly %d bytes, got %d"
                         % (IMG_SIZE, len(data)))
    out = []
    for seq in range(CHUNKS):
        out.append(data[seq * CHUNK:(seq + 1) * CHUNK])
    return out


def build_start_cmd():
    # ATT Write Request: opcode 0x12, handle 0x000D, value AC 00 00 CA
    return bytes([0x12]) + struct.pack("<H", NUS_RX_HANDLE) + CMD_START


def build_cccd_write():
    return bytes([0x12]) + struct.pack("<H", NUS_CCCD_HANDLE) + bytes([0x01, 0x00])


def build_image_cmd(seq, chunk):
    assert len(chunk) == CHUNK
    return bytes([0x52]) + struct.pack("<H", NUS_RX_HANDLE) + \
        bytes([0xAC, 0x02]) + struct.pack(">H", seq) + chunk


class Hci:
    def __init__(self, dev_id=0):
        self.dev_id = dev_id
        self.sock = None
        self.user_channel = False
        self.conn_handle = None
        self.outstanding = 0
        self.buf = b""

    def open(self):
        # Always exclusive: the kernel detaches hci from the host stack,
        # so nothing local can kill our connection. Needs
        # `hciconfig hci<dev> down` before running.
        self.user_channel = False
        try:
            self.sock = socket.socket(socket.AF_BLUETOOTH,
                                      socket.SOCK_RAW, BTPROTO_HCI)
            self.sock.bind((self.dev_id, HCI_CHANNEL_USER))
            self.user_channel = True
        except Exception as e:
            raise SystemExit(
                "user channel failed (%s): run hciconfig hci%d down "
                "first, then retry" % (e, self.dev_id))
        # Fresh controller after bind: replay the kernel's own UP
        # init verbatim (see KERNEL_UP_INIT, captured in up.log).
        # Reset+masks alone leave Extended Create refused (status
        # 12); with this sequence the controller behaves kernel-up.
        for op, hexparams in KERNEL_UP_INIT:
            self.cmd(op, bytes.fromhex(hexparams.replace(" ", "")))
            if op == 0x0C03:
                time.sleep(0.2)
        self.sock.setblocking(False)

    def close(self):
        if self.sock is not None:
            try:
                self.sock.close()
            except OSError:
                pass
            self.sock = None

    def _send_hci(self, pkt):
        self.sock.send(pkt)

    def cmd(self, opcode, params=b"", expect_complete=True, timeout=5.0):
        """Send an HCI command, wait for Command Status/Complete."""
        pkt = struct.pack("<BHB", HCI_COMMAND_PKT, opcode, len(params)) + params
        self._send_hci(pkt)
        deadline = time.time() + timeout
        while time.time() < deadline:
            r, _, _ = select.select([self.sock], [], [], 0.2)
            if not r:
                continue
            data = self.sock.recv(4096)
            if not data:
                continue
            if data[0] == HCI_EVENT_PKT:
                evt = data[1]
                if evt == EVT_CMD_STATUS and len(data) >= 7:
                    status = data[3]
                    op = data[5] | (data[6] << 8)
                    if op == opcode:
                        if status != 0:
                            raise RuntimeError("command %04x status %d" % (opcode, status))
                        if not expect_complete:
                            return None
                elif evt == EVT_CMD_COMPLETE and len(data) >= 6:
                    op = data[4] | (data[5] << 8)
                    if op == opcode:
                        status = data[6] if len(data) > 6 else 0
                        if status != 0:
                            raise RuntimeError("command %04x complete status %d"
                                               % (opcode, status))
                        return data[7:] if len(data) > 7 else b""
                else:
                    self._stash(data)
        raise TimeoutError("timeout waiting for command %04x" % opcode)

    def _stash(self, data):
        # Keep non-command packets for the event loop (called with full packet).
        self.buf += b"\n"  # marker; real queue lives in poll loop below
        pending.append(data)

    def set_random_address(self, mac):
        self.cmd(OP_LE_SET_RANDOM_ADDR, mac_to_bytes(mac))

    def whitelist_add(self, mac, addr_type=CARD_ADDR_TYPE):
        self.cmd(OP_LE_ADD_WHITE_LIST, bytes([addr_type]) + mac_to_bytes(mac))

    def whitelist_remove(self, mac, addr_type=CARD_ADDR_TYPE):
        try:
            self.cmd(OP_LE_REMOVE_WHITE_LIST, bytes([addr_type]) + mac_to_bytes(mac))
        except RuntimeError:
            pass

    def cancel_create(self):
        # A running LE scan makes creates fail with Command Disallowed.
        try:
            self.cmd(OP_LE_SET_SCAN_ENABLE, b"\x00\x00", expect_complete=True, timeout=2.0)
        except (TimeoutError, RuntimeError):
            pass
        try:
            self.cmd(OP_LE_CREATE_CONN_CANCEL, b"", expect_complete=False, timeout=2.0)
        except (TimeoutError, RuntimeError):
            pass
        time.sleep(0.3)
        # Drain stale events.
        self.drain(0.3)

    def drain(self, seconds):
        end = time.time() + seconds
        while time.time() < end:
            r, _, _ = select.select([self.sock], [], [], 0.1)
            if r:
                try:
                    data = self.sock.recv(4096)
                    if data:
                        pending.append(data)
                except OSError:
                    break

    def ext_create_conn(self):
        # Phone params from snoop rec#612 etc: filter=whitelist(1), own=random(1).
        filt = 1
        own = 1
        peer_type = 0
        peer = b"\x00" * 6
        phys = 0x07
        block = b""
        for _ in range(3):
            block += struct.pack("<HHHHHHHH",
                                 0x0060, 0x0030,  # scan int/win (60/30 ms)
                                 0x0018, 0x0028,  # interval min/max (30/50 ms)
                                 0x0000, 0x01F4,  # latency 0, supervision 5 s
                                 0x0000, 0x0000)  # CE 0/0
        params = struct.pack("<BBB6sB", filt, own, peer_type, peer, phys) + block
        self.cmd(OP_LE_EXT_CREATE_CONN, params, expect_complete=False, timeout=3.0)

    def set_data_length(self, handle):
        params = struct.pack("<HHH", handle, DATA_LENGTH_OCTETS,
                             DATA_LENGTH_TIME)
        # Status only; Data Length Change arrives later as an LE event.
        self.cmd(OP_LE_SET_DATA_LENGTH, params, expect_complete=False, timeout=3.0)

    def conn_update(self, handle, int_min, int_max):
        # Phone recipe: 7.5 ms for discovery, 45 ms for streaming.
        params = struct.pack("<HHHHHHH", handle, int_min, int_max,
                             0x0000, 0x01F4, 0x0000, 0x0000)
        try:
            self.cmd(OP_LE_CONN_UPDATE, params, expect_complete=False, timeout=3.0)
        except (TimeoutError, RuntimeError):
            pass

    def set_phy_2m(self, handle):
        # Phone recipe: 2M/2M PHY just before the picture streams.
        params = struct.pack("<HBBBH", handle, 0x00, 0x02, 0x02, 0x0000)
        try:
            self.cmd(OP_LE_SET_PHY, params, expect_complete=False, timeout=3.0)
        except (TimeoutError, RuntimeError):
            pass

    def disconnect(self, handle, reason=0x13):
        pkt = (bytes([HCI_COMMAND_PKT]) + struct.pack("<H", OP_DISCONNECT)
               + bytes([3]) + struct.pack("<HB", handle, reason))
        self._send_hci(pkt)

    def acl_send(self, handle, l2_payload):
        # L2CAP header: len + CID 0x0004 (ATT).
        l2 = struct.pack("<HH", len(l2_payload), 0x0004) + l2_payload
        h = handle | (0 << 12)  # PB=00 start, BC=00
        pkt = struct.pack("<BHH", HCI_ACL_PKT, h, len(l2)) + l2
        self.sock.send(pkt)
        self.outstanding += 1

    def wait_conn_complete(self, timeout=30.0):
        """Wait for LE Enhanced Connection Complete with status 0."""
        deadline = time.time() + timeout
        while time.time() < deadline:
            r, _, _ = select.select([self.sock], [], [], 0.5)
            if not r:
                continue
            data = self.sock.recv(4096)
            if not data or data[0] != HCI_EVENT_PKT:
                continue
            if data[1] == EVT_LE_META and len(data) >= 6 and data[3] == LE_SUB_ENH_CONN_COMPLETE:
                status = data[4]
                handle = data[5] | (data[6] << 8)
                peer = mac_to_str(data[9:15]) if len(data) >= 15 else "?"
                if status == 0:
                    self.conn_handle = handle
                    return handle, peer
                # status != 0: keep waiting (phone retries show failures too)
            elif data[1] == EVT_DISCONNECT:
                pending.append(data)
            else:
                pending.append(data)
        raise TimeoutError("no connection complete within %.0fs "
                           "(is the card awake? press its button)" % timeout)


pending = []


class GattSession:
    """ATT event pump for one connection handle."""

    def __init__(self, hci, handle):
        self.hci = hci
        self.handle = handle
        self.cap = 3
        self.notifies = []  # list of (attr_handle, value)
        self.resps = []  # other ATT responses (discovery)
        self.write_rsps = 0
        self.mtu_reqs = 0
        self.phy_updates = 0
        self.disconnected = False
        self.disc_reason = None

    def _handle_acl(self, data):
        if len(data) < 9:
            return
        h = data[1] | ((data[2] & 0x0F) << 8)
        if h != self.handle:
            return
        acl_len = data[3] | (data[4] << 8)
        l2_len = data[5] | (data[6] << 8)
        cid = data[7] | (data[8] << 8)
        pay = data[9:9 + l2_len]
        if cid == 0x0005:
            self._handle_le_signal(pay)
        if cid != 0x0004 or not pay:
            return
        op = pay[0]
        if op == 0x02:  # MTU Req: answer 517 like the phone
            self.mtu_reqs += 1
            rsp = bytes([0x03]) + struct.pack("<H", ATT_MTU_REPLY)
            self.hci.acl_send(self.handle, rsp)
        elif op == 0x13:  # Write Rsp
            self.write_rsps += 1
        elif op in (0x01, 0x05, 0x09, 0x0B, 0x11):
            self.resps.append(pay)  # discovery responses / errors
        elif op == 0x1B:  # Notification
            if len(pay) >= 3:
                ah = pay[1] | (pay[2] << 8)
                self.notifies.append((ah, pay[3:]))

    def _handle_le_signal(self, pay):
        # Connection Parameter Update Request: code 0x12 -> accept (0x13).
        if len(pay) >= 4 and pay[0] == 0x12:
            ident = pay[1]
            rsp = bytes([0x13, ident]) + struct.pack("<H", 2) + struct.pack("<H", 0)
            h = self.handle
            l2 = struct.pack("<HH", len(rsp), 0x0005) + rsp
            pkt = struct.pack("<BHH", HCI_ACL_PKT, h, len(l2)) + l2
            try:
                self.hci.sock.send(pkt)
            except OSError:
                pass

    def _handle_evt(self, data):
        if len(data) < 3 or data[0] != HCI_EVENT_PKT:
            return
        evt = data[1]
        if evt == EVT_NUM_COMPLETED and len(data) >= 7:
            n = data[3]
            pos = 4
            for _ in range(n):
                if pos + 4 > len(data):
                    break
                h = data[pos] | (data[pos + 1] << 8)
                count = data[pos + 2] | (data[pos + 3] << 8)
                if h == self.handle:
                    self.hci.outstanding = max(0, self.hci.outstanding - count)
                pos += 4
        elif evt == EVT_DISCONNECT and len(data) >= 7:
            h = data[4] | (data[5] << 8)
            if h == self.handle:
                self.disconnected = True
                self.disc_reason = data[6] if len(data) > 6 else -1
        elif evt == EVT_LE_META and len(data) >= 9 and data[3] == 0x0C:
            # LE PHY Update Complete: status(1) handle(2) tx(1) rx(1).
            h = data[5] | (data[6] << 8)
            if h == self.handle and data[4] == 0:
                self.phy_updates += 1

    def pump(self, timeout=0.05):
        """Process queued + newly arrived packets for up to timeout seconds."""
        end = time.time() + timeout
        while pending:
            self._handle_evt_or_acl(pending.pop(0))
        while time.time() < end:
            r, _, _ = select.select([self.hci.sock], [], [], max(0.0, end - time.time()))
            if not r:
                break
            try:
                data = self.hci.sock.recv(4096)
            except OSError:
                break
            if data:
                self._handle_evt_or_acl(data)

    def _handle_evt_or_acl(self, data):
        if not data:
            return
        if data[0] == HCI_ACL_PKT:
            self._handle_acl(data)
        elif data[0] == HCI_EVENT_PKT:
            self._handle_evt(data)

    def wait_write_rsp(self, timeout=5.0, base=None):
        if base is None:
            base = self.write_rsps
        deadline = time.time() + timeout
        while time.time() < deadline:
            self.pump(0.2)
            if self.write_rsps > base:
                return
            if self.disconnected:
                raise RuntimeError("disconnected during write (reason %s)" % self.disc_reason)
        raise TimeoutError("no Write Response")

    def wait_notify(self, attr_handle, value_prefix=None, timeout=8.0):
        deadline = time.time() + timeout
        while time.time() < deadline:
            self.pump(0.2)
            for ah, val in self.notifies:
                if ah == attr_handle and (value_prefix is None or val == value_prefix):
                    return val
            if self.disconnected:
                raise RuntimeError("disconnected while waiting for notify")
        have = [(hex(a), v.hex()) for a, v in self.notifies[-5:]]
        raise TimeoutError("no notify on 0x%04x (last: %s)" % (attr_handle, have))

    def write_req(self, payload, timeout=5.0):
        # Capture the counter BEFORE sending: a fast card answers within
        # the drain pump below, and that answer must count.
        base = self.write_rsps
        self.hci.acl_send(self.handle, payload)
        self.pump(0.05)
        self.wait_write_rsp(timeout, base=base)

    def write_cmd(self, payload):
        # Backpressure: at most cap (3, like the phone's in-flight max)
        # packets in flight; pump() notices a dropped link while waiting.
        while self.hci.outstanding >= self.cap:
            if self.disconnected:
                raise RuntimeError("disconnected during stream (reason %s)"
                                   % self.disc_reason)
            self.pump(0.05)
        self.hci.acl_send(self.handle, payload)

    def att_exchange(self, req, timeout=5.0):
        """Send one ATT request, return the first response/error payload."""
        base = len(self.resps)
        self.hci.acl_send(self.handle, req)
        deadline = time.time() + timeout
        while time.time() < deadline:
            self.pump(0.2)
            if len(self.resps) > base:
                return self.resps[base]
            if self.disconnected:
                raise RuntimeError("disconnected during discovery (reason %s)"
                                   % self.disc_reason)
        raise TimeoutError("no ATT response to %s" % req.hex(" "))


def discover(sess):
    """Phone-style GATT discovery (cf. snoop handle 7, rec#1027-1134).

    The card drops the connection if we write CCCD without discovering
    first, so walk the database like the phone does: primary services,
    characteristic declarations, descriptors.
    """
    start = 0x0001
    while start <= 0xFFFF:
        req = bytes([0x10]) + struct.pack("<HHH", start, 0xFFFF, 0x2800)
        r = sess.att_exchange(req)
        if r[0] == 0x01 or len(r) < 2:  # Error Rsp: discovery done
            break
        ln = r[1]
        if ln < 6 or len(r) < 2 + ln:
            break
        last_end = start
        i = 2
        while i + ln <= len(r):
            last_end = r[i + 2] | (r[i + 3] << 8)
            i += ln
        if last_end >= 0xFFFF:
            break
        start = last_end + 1
    start = 0x0001
    while start <= 0xFFFF:
        req = bytes([0x08]) + struct.pack("<HHH", start, 0xFFFF, 0x2803)
        r = sess.att_exchange(req)
        if r[0] == 0x01 or len(r) < 2:
            break
        ln = r[1]
        if ln < 7 or len(r) < 2 + ln:
            break
        last_decl = start
        i = 2
        while i + ln <= len(r):
            last_decl = r[i] | (r[i + 1] << 8)
            i += ln
        if last_decl >= 0xFFFF:
            break
        start = last_decl + 1
    start = 0x0010  # phone starts here; the CCCD lives at 0x0010
    while start <= 0xFFFF:
        req = bytes([0x04]) + struct.pack("<HH", start, 0xFFFF)
        r = sess.att_exchange(req)
        if r[0] == 0x01 or len(r) < 2:
            break
        rec = 4 if r[1] == 1 else 18
        if len(r) < 2 + rec:
            break
        last_h = start
        i = 2
        while i + rec <= len(r):
            last_h = r[i] | (r[i + 1] << 8)
            i += rec
        if last_h >= 0xFFFF:
            break
        start = last_h + 1


# Exact init the kernel sends on `hciconfig hci0 up` (captured in
# up.log on this box), replayed verbatim on the user channel after our
# own Reset. The controller refuses LE Extended Create (status 12) with
# only Reset+masks; with this sequence it behaves like kernel-up.
KERNEL_UP_INIT = [
    (0x0C03, ""),
    (0x1003, ""),
    (0x1001, ""),
    (0x1009, ""),
    (0x1002, ""),
    (0x0C56, "01"),
    (0x0C45, "02"),
    (0x0C58, ""),
    (0x1004, "01"),
    (0x1005, ""),
    (0x0C23, ""),
    (0x0C14, ""),
    (0x0C25, ""),
    (0x0C38, ""),
    (0x0C39, ""),
    (0x0C16, "00 7d"),
    (0x2003, ""),
    (0x2060, ""),
    (0x201C, ""),
    (0x0C01, "ff ff fb ff 07 f8 bf 3d"),
    (0x080F, "05 00"),
    (0x0C1B, ""),
    (0x0C5A, ""),
    (0x0C46, ""),
    (0x1004, "02"),
    (0x2001, "ff 1f 8a 03 00 00 00 00"),
    (0x204B, ""),
    (0x200F, ""),
    (0x2010, ""),
    (0x202A, ""),
    (0x2029, ""),
    (0x202E, "84 03"),
    (0x202F, ""),
    (0x2023, ""),
    (0x203B, ""),
    (0x0C6D, "01 00"),
    (0x2074, "20 01"),
]


def connect_card(hci, args):
    """One connection: cancel stale, set addr, whitelist, create, MTU."""
    hci.cancel_create()
    hci.set_random_address(args.own_addr)
    hci.whitelist_remove(args.mac)
    hci.whitelist_add(args.mac)
    hci.ext_create_conn()
    handle, _ = hci.wait_conn_complete(timeout=CONNECT_TIMEOUT)
    # Fresh link state: the controller reuses the same handle number for
    # every connection (always 0x0800 here), while the phone gets a fresh
    # handle each time. Anything still queued (e.g. our own hangup's
    # disconnect complete, late NCPs, old responses) belongs to the
    # PREVIOUS connection and would poison this one, so drop it all.
    # Same for the in-flight counter: a new link starts empty.
    del pending[:]
    hci.outstanding = 0
    sess = GattSession(hci, handle)
    # Card sends MTU Req (247) right after connect; answer 517.
    deadline = time.time() + 5.0
    while sess.mtu_reqs == 0 and time.time() < deadline:
        sess.pump(0.3)
    return handle, sess


def run_once(hci, args, image):
    try:
        handle, sess = connect_card(hci, args)
        hci.conn_update(handle, 0x0006, 0x0006)
        discover(sess)
        hci.conn_update(handle, 0x0024, 0x0024)
        hci.set_data_length(handle)
        hci.set_phy_2m(handle)
        # Phone waits ~400 ms for the 2M switch to finish before touching
        # CCCD; writing mid-switch drops the link.
        time.sleep(0.5)
        sess.write_req(build_cccd_write())
        sess.write_req(build_start_cmd())
        sess.wait_notify(NUS_TX_HANDLE, STATE_NTF, timeout=8.0)
        chunks = chunk_image(image)
        for seq, ch in enumerate(chunks):
            if sess.disconnected:
                raise RuntimeError("disconnected during stream (reason %s)"
                                   % sess.disc_reason)
            sess.write_cmd(build_image_cmd(seq, ch))
            sess.pump(0.0)
            # Phone pace: ~1 packet per ~9 ms, steady, no bursts.
            time.sleep(0.009)
            if seq % 50 == 0:
                log("  %d/%d" % (seq, len(chunks)), flush=True)
        # Drain completions, wait for done notify.
        sess.wait_notify(NUS_TX_HANDLE, DONE_NTF, timeout=30.0)
        log("done", flush=True)
        try:
            hci.disconnect(handle)
            time.sleep(0.5)
        except OSError:
            pass
    finally:
        try:
            hci.whitelist_remove(args.mac)
        except Exception:
            pass


def run_live(args, image):
    if os.geteuid() != 0:
        raise SystemExit("must run as root (sudo) for raw HCI access")
    hci = Hci()
    hci.open()
    try:
        log("start sending %s to %s from %s" % (args.image, args.mac, args.own_addr),
            flush=True)
        try:
            run_once(hci, args, image)
        except (TimeoutError, RuntimeError, OSError) as e:
            try:
                hci.cancel_create()
            except Exception:
                pass
            raise SystemExit("failed: %s" % e)
    finally:
        hci.close()


def main():
    ap = argparse.ArgumentParser(description="Send a 120000-byte picture to Inkcard over BLE")
    ap.add_argument("mac", help="card address, e.g. F2:60:31:31:81:96")
    ap.add_argument("image", help="120000-byte picture file")
    ap.add_argument("--own-mac", default=None, metavar="OWN_MAC",
                    help="our random address (default: fresh random each run)")
    args = ap.parse_args()
    check_mac(args.mac, "card")
    args.own_addr = args.own_mac or random_static_addr()
    check_mac(args.own_addr, "own")
    try:
        with open(args.image, "rb") as f:
            image = f.read()
    except OSError as e:
        raise SystemExit("cannot read %s: %s" % (args.image, e))
    if len(image) != IMG_SIZE:
        raise SystemExit("image must be exactly %d bytes (got %d)"
                         % (IMG_SIZE, len(image)))
    run_live(args, image)


if __name__ == "__main__":
    main()
