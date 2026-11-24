"""WeChat 4.1's own picture format "wxgf" (an HEVC picture inside): src/wechat/wxgf.py.

Why (2026-11-24, the production PC): every plain picture file a creator sent decrypted to ``wxgf…``; the bot took none
of them for a picture and sent a screenshot of the chat window to the drafting model and the hat photo index.

The files here are made up (the partitions hold no real HEVC): the parser, which partition is the picture, where the
ffmpeg program is looked for and how it is run are tested as they are; the HEVC decoding itself is a stand-in (a real
wxgf file is private: ``WXGF_SAMPLE_DIR`` points at decrypted samples for the one test that decodes for real).
"""

import io
import logging
import os
import subprocess
import sys
from pathlib import Path

import pytest
from PIL import Image

from src.wechat import image_key as K
from src.wechat import media, record_pictures, wxgf
from tests.test_image_lookup import ADMIN, AES, XOR, Tree, jpeg

CODE4, CODE3 = b"\x00\x00\x00\x01", b"\x00\x00\x01"


def part(payload: bytes, code: bytes = CODE4) -> bytes:
    """One partition: its length (start code and payload), then the start code and the payload."""
    return (len(code) + len(payload)).to_bytes(4, "big") + code + payload


def wxgf_file(*payloads: bytes, header: int = 20, code: bytes = CODE4) -> bytes:
    head = b"wxgf" + bytes([header]) + bytes(header - 5)
    return head + b"".join(part(p, code) for p in payloads)


def noise(n: int, seed: int = 7) -> bytes:
    """Bytes without a start code in them (no zero at all)."""
    return bytes(1 + (i * seed) % 250 for i in range(n))


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    monkeypatch.setitem(wxgf._ffmpeg_seen, "at", 0.0)
    monkeypatch.setitem(wxgf._ffmpeg_seen, "path", "")
    monkeypatch.delenv("FFMPEG_PATH", raising=False)


def test_the_partitions_are_the_length_prefixed_streams_after_the_header():
    a, b = noise(300), noise(40, 3)
    data = wxgf_file(a, b)
    assert wxgf.is_wxgf(data) and not wxgf.is_wxgf(b"\xff\xd8\xff" + a) and not wxgf.is_wxgf(None) and not wxgf.is_wxgf(b"")
    assert wxgf.partitions(data) == [(24, 304), (24 + 304 + 4, 44)]
    assert data[24:24 + 304] == CODE4 + a
    # (anything else, a cut file, a header length past the end: nothing)
    assert wxgf.partitions(b"\xff\xd8\xff" + a) == [] and wxgf.partitions(b"wxgf" + bytes(5)) == []
    assert wxgf.partitions(b"wxgf" + bytes([250]) + bytes(40)) == []
    # (a start code whose length does not fit the file is passed over; the real one after it is found)
    bad = b"wxgf" + bytes([20]) + bytes(15) + (10 ** 6).to_bytes(4, "big") + CODE4 + noise(10) + part(a)
    assert wxgf.partitions(bad) == [(len(bad) - 304, 304)]


def test_a_file_with_three_byte_start_codes_only_is_read_too():
    a = noise(200)
    data = wxgf_file(a, code=CODE3)
    assert wxgf.partitions(data) == [(24, 203)] and wxgf.still_stream(data) == CODE3 + a


def test_a_still_picture_is_the_largest_partition_and_an_animation_is_none():
    big, small = noise(900), noise(60, 5)
    assert wxgf.still_stream(wxgf_file(big)) == CODE4 + big
    assert wxgf.still_stream(wxgf_file(small, big)) == CODE4 + big          # (a mask and the picture: the larger one)
    frames = [noise(300, k) for k in (3, 5, 7, 11)]
    animated = wxgf_file(*frames)                                           # (four frames, none most of the file)
    assert wxgf.still_stream(animated) is None and wxgf.to_jpeg(animated) is None
    assert wxgf.why_not(animated) == "an animated one (a sticker)"
    assert wxgf.still_stream(b"wxgf" + bytes(40)) is None and wxgf.why_not(b"wxgf" + bytes(40)) == "no HEVC stream found in it"


def test_ffmpeg_is_looked_for_in_the_setting_next_to_the_program_the_working_folder_and_the_path(tmp_path, monkeypatch):
    name = "ffmpeg.exe" if os.name == "nt" else "ffmpeg"
    program, work, named, elsewhere = (tmp_path / d for d in ("program", "work", "named", "elsewhere"))
    for folder in (program, work, named, elsewhere):
        folder.mkdir()
        (folder / name).write_bytes(b"x")
    monkeypatch.setattr(sys, "executable", str(program / "python"))
    monkeypatch.chdir(work)
    monkeypatch.setattr(wxgf.shutil, "which", lambda _name: str(elsewhere / name))
    monkeypatch.setenv("FFMPEG_PATH", str(named / name))
    assert wxgf.ffmpeg_path(now=1.0) == str(named / name)
    wxgf._ffmpeg_seen.update(at=0.0, path="")
    monkeypatch.setenv("FFMPEG_PATH", str(tmp_path / "missing" / name))     # (a setting that names nothing: the next one)
    assert wxgf.ffmpeg_path(now=1.0) == str((program / name).resolve())
    (program / name).unlink()                                               # (what was found is gone: looked for again)
    assert Path(wxgf.ffmpeg_path(now=2.0)).resolve() == (work / name).resolve()
    (work / name).unlink()
    assert wxgf.ffmpeg_path(now=3.0) == str(elsewhere / name)
    # (none anywhere: "" is believed for FFMPEG_LOOK_SEC, then looked for again)
    wxgf._ffmpeg_seen.update(at=0.0, path="")
    monkeypatch.setattr(wxgf.shutil, "which", lambda _name: None)
    assert wxgf.ffmpeg_path(now=10.0) == ""
    (work / name).write_bytes(b"x")
    assert wxgf.ffmpeg_path(now=10.0 + wxgf.FFMPEG_LOOK_SEC - 1) == ""
    assert wxgf.ffmpeg_path(now=10.0 + wxgf.FFMPEG_LOOK_SEC + 1) != ""


def test_the_ffmpeg_program_gets_the_stream_on_stdin_and_gives_the_jpeg_on_stdout(monkeypatch):
    stream, picture, calls = CODE4 + noise(500), jpeg(40, 30), []

    def run(command, **kw):
        calls.append((command, kw))
        return subprocess.CompletedProcess(command, 0, stdout=picture, stderr=b"")

    monkeypatch.setattr(wxgf.subprocess, "run", run)
    assert wxgf._with_ffmpeg(stream, "/x/ffmpeg") == picture
    command, kw = calls[0]
    assert command == ["/x/ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "hevc", "-i", "pipe:0", "-frames:v", "1",
                       "-c:v", "mjpeg", "-q:v", "2", "-f", "image2", "pipe:1"]
    assert kw["input"] == stream and kw["timeout"] == wxgf.FFMPEG_SEC and kw["capture_output"] is True
    # (a failed run, an answer that is no JPEG, a program that cannot be started, one that hangs: None, never an error)
    monkeypatch.setattr(wxgf.subprocess, "run", lambda c, **kw: subprocess.CompletedProcess(c, 1, stdout=b"", stderr=b"e"))
    assert wxgf._with_ffmpeg(stream, "/x/ffmpeg") is None
    monkeypatch.setattr(wxgf.subprocess, "run", lambda c, **kw: subprocess.CompletedProcess(c, 0, stdout=b"oops", stderr=b""))
    assert wxgf._with_ffmpeg(stream, "/x/ffmpeg") is None

    def missing(command, **kw):
        raise FileNotFoundError(command[0])

    def hangs(command, **kw):
        raise subprocess.TimeoutExpired(command, kw["timeout"])

    for broken in (missing, hangs):
        monkeypatch.setattr(wxgf.subprocess, "run", broken)
        assert wxgf._with_ffmpeg(stream, "/x/ffmpeg") is None


def test_to_jpeg_tries_pyav_first_then_the_program_and_says_why_not(monkeypatch):
    data, picture, order = wxgf_file(noise(700)), jpeg(64, 48), []
    monkeypatch.setattr(wxgf, "_with_av", lambda stream: order.append("av") or picture)
    monkeypatch.setattr(wxgf, "_with_ffmpeg", lambda stream, program: order.append("ffmpeg") or picture)
    monkeypatch.setattr(wxgf, "ffmpeg_path", lambda now=None: "/x/ffmpeg")
    assert wxgf.to_jpeg(data) == picture and order == ["av"]
    order.clear()
    monkeypatch.setattr(wxgf, "_with_av", lambda stream: order.append("av") and None)
    assert wxgf.to_jpeg(data) == picture and order == ["av", "ffmpeg"]
    # (neither: None, and the reason names what to install; a decoder that fails: said so)
    monkeypatch.setattr(wxgf, "ffmpeg_path", lambda now=None: "")
    monkeypatch.setattr(wxgf, "can_decode", lambda: False)
    assert wxgf.to_jpeg(data) is None
    assert "ffmpeg.exe" in wxgf.why_not(data) and "FFMPEG_PATH" in wxgf.why_not(data)
    monkeypatch.setattr(wxgf, "can_decode", lambda: True)
    assert wxgf.why_not(data) == "the HEVC decoder could not read it"
    # (what is no picture is not passed on)
    monkeypatch.setattr(wxgf, "_with_av", lambda stream: b"not a jpeg")
    assert wxgf.to_jpeg(data) is None


def test_a_wxgf_picture_file_of_wechat_comes_out_as_a_jpeg_when_it_can_be_decoded(tmp_path, monkeypatch, caplog):
    """The plain ``.dat`` of a received picture: V2-encrypted wxgf.  With a decoder the lookup gives the picture itself
    (no thumbnail, no screenshot of the window); without one it is as before: not a picture, and the log says why."""
    tree = Tree(tmp_path, monkeypatch)
    data, picture = wxgf_file(noise(4000)), jpeg(1080, 1440)
    folder = tree.account / "msg" / "attach" / media.hashlib.md5(ADMIN.encode()).hexdigest() / "2026-11" / "Img"
    folder.mkdir(parents=True)
    plain = folder / "aaaa.dat"
    plain.write_bytes(K.encode_v4(data, AES, XOR, version=2))
    os.utime(plain, (tree.now, tree.now))
    thumb = tree.put(ADMIN, "aaaa_t.dat", jpeg(157, 210), month="2026-11")
    assert thumb.is_file()
    monkeypatch.setattr(wxgf, "to_jpeg", lambda raw: picture if raw == data else None)
    out = media.decode_wechat_dat_image(plain, tree.cache)
    assert out is not None and out.suffix == ".jpg" and out.read_bytes() == picture
    with Image.open(out) as image:
        assert image.size == (1080, 1440)
    found = tree.locate(ADMIN, allow_thumbnail=False)                       # (the relay's lookup: never a thumbnail)
    assert found and Path(found).read_bytes() == picture
    # (record pictures: the same)
    monkeypatch.setattr(record_pictures.image_key, "_keys", K.ImageKeys(scan=lambda block: None))
    assert record_pictures._picture_of(plain, False) == (picture, "jpg", False, "")
    # (no decoder: nothing, as before; the log names the format and what is missing)
    monkeypatch.setattr(wxgf, "to_jpeg", lambda raw: None)
    monkeypatch.setattr(wxgf, "can_decode", lambda: False)
    assert record_pictures._picture_of(plain, False) == (None, "", False, "v2-wxgf")
    with caplog.at_level(logging.INFO):
        assert media.decode_wechat_dat_image(plain, tmp_path / "cache2") is None
        assert tree.locate(ADMIN, allow_thumbnail=False) == ""
    text = caplog.text
    assert "wxgf" in text and "not supported" in text and "ffmpeg" in text


@pytest.mark.skipif(not os.environ.get("WXGF_SAMPLE_DIR"), reason="needs decrypted wxgf samples (WXGF_SAMPLE_DIR), private")
def test_real_samples_decode_to_pictures():
    """Run by hand with real, decrypted wxgf files (``*.wxgf`` in WXGF_SAMPLE_DIR; they never go into the repo)."""
    folder = Path(os.environ["WXGF_SAMPLE_DIR"])
    samples = sorted(folder.glob("*.wxgf"))
    assert samples, "no *.wxgf in WXGF_SAMPLE_DIR"
    assert wxgf.can_decode(), "no HEVC decoder here (PyAV or ffmpeg)"
    for path in samples:
        picture = wxgf.to_jpeg(path.read_bytes())
        assert picture is not None, path.name
        with Image.open(io.BytesIO(picture)) as image:
            assert image.width >= 100 and image.height >= 100


def test_the_probe_tool_says_what_became_of_a_wxgf_file(tmp_path, monkeypatch):
    import importlib.util
    spec = importlib.util.spec_from_file_location("image_probe_wxgf", Path(__file__).resolve().parent.parent / "tools" / "image_probe.py")
    probe = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(probe)
    tree = Tree(tmp_path, monkeypatch)
    data = wxgf_file(noise(3000))
    folder = tree.account / "msg" / "attach" / ("f" * 32) / "2026-11" / "Img"
    folder.mkdir(parents=True)
    plain = folder / "bbbb.dat"
    plain.write_bytes(K.encode_v4(data, AES, XOR, version=2))
    keys = K.ImageKeys(scan=lambda block: None)
    monkeypatch.setattr(probe.W, "to_jpeg", lambda raw: jpeg(720, 960))
    assert probe.describe(plain, keys) == "V2: OK 720x960 jpeg (wxgf, HEVC decoded)"
    monkeypatch.setattr(probe.W, "to_jpeg", lambda raw: None)
    monkeypatch.setattr(probe.W, "can_decode", lambda: False)
    said = probe.describe(plain, keys)
    assert said.startswith("V2: wxgf (a sticker or an HEVC picture, not supported: no HEVC decoder on this computer")
