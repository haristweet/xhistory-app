"""テスト用の架空アーカイブを作る: make_zip.py 出力先 [zip64]"""
import json, sys, zipfile, struct, zlib
def js(name, rows): return f"window.YTD.{name}.part0 = " + json.dumps(rows, ensure_ascii=False)
def tw(id, at, text, **k): return {"tweet": {"id_str": id, "created_at": at, "full_text": text, "favorite_count": "0", "retweet_count": "0", "entities": {}, **k}}
def png():
    c = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    return b"\x89PNG\r\n\x1a\n" + c(b"IHDR", struct.pack(">IIBBBBB", 80, 60, 8, 2, 0, 0, 0)) + c(b"IDAT", zlib.compress((b"\0" + b"\xa3\x3a\x1c" * 80) * 60)) + c(b"IEND", b"")
long = "長文です。" * 60
rows = [
  tw("1", "Sat Dec 22 15:30:00 +0000 2018", "JSTでは23日 &lt;b&gt;&amp; <img src=x onerror=window.pwned=1> https://t.co/a", favorite_count="7", entities={"urls": [{"url": "https://t.co/a", "expanded_url": "https://example.com/page"}]}),
  tw("2", "Mon Jun 01 03:00:00 +0000 2020", "写真 https://t.co/m", favorite_count="99", extended_entities={"media": [{"url": "https://t.co/m"}, {"url": "https://t.co/m"}]}),
  tw("3", "Tue Jun 02 03:00:00 +0000 2020", "@friend 返信です", in_reply_to_status_id_str="9"),
  tw("4", "Wed Jun 03 03:00:00 +0000 2020", "RT @friend: 拡散"),
  tw("5", "Fri Mar 03 03:00:00 +0000 2023", long[:130] + "… https://t.co/z"),
]
part1 = [tw(str(1000 + i), f"Thu Jan {i % 28 + 1:02d} 03:00:00 +0000 2015", f"まとめ {i}") for i in range(200)] + [rows[0]]
note = [{"noteTweet": {"createdAt": "2023-03-03T03:00:00.000Z", "core": {"text": long + "おわり", "urls": []}}}]
out = open(sys.argv[1], "wb")
class NoSeek:  # シーク不可の出力 + force_zip64 相当でデータ記述子つきZIPも確認
    def write(self, b): return out.write(b)
    def flush(self): out.flush()
z64 = len(sys.argv) > 2
if z64: zipfile.ZIP64_LIMIT = 10; zipfile.ZIP_FILECOUNT_LIMIT = 1
with zipfile.ZipFile(NoSeek() if z64 else out, "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr("data/account.js", js("account", [{"account": {"username": "tester"}}]))
    z.writestr("data/tweets.js", js("tweets", rows))
    z.writestr("data/tweets-part1.js", js("tweets", part1))
    z.writestr("data/note-tweet.js", js("note_tweet", note))
    z.writestr("data/tweet-headers.js", js("tweet_headers", [{"tweet": {"tweet_id": "1"}}]))
    z.writestr("data/tweets_media/2-a.png", png(), zipfile.ZIP_STORED)
    z.writestr("data/tweets_media/2-b.png", png())
