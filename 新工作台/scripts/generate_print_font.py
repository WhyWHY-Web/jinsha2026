#!/usr/bin/env python3
"""Generate static subsetted Noto Sans SC woff2 and gzipped TTF fonts for PDF embedding.

Windows Chrome's Skia PDF backend falls back to Type3 glyphs for variable TTFs and CFF OTFs.
Instantiating NotoSansSC-VF.ttf to static TrueType weights (400/700) and subsetting to woff2
ensures Chrome embeds Type0 (Identity-H) NotoSansSC fonts with full searchable text.
With --ttf-gz, also emits a static Regular 400 TTF subset compressed as NotoSansSC-Regular.ttf.gz
for client-side vector text-layer PDF generation via jsPDF.
"""

from __future__ import annotations

import argparse
import gzip
from io import BytesIO
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont


DEFAULT_SOURCE = Path(r"C:\Windows\Fonts\NotoSansSC-VF.ttf")
ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT_DIR = ROOT / "public" / "fonts"


def common_modern_hanzi() -> set[str]:
    """Curated high-frequency modern Chinese characters covering ordinary user-input briefs."""
    # ~850 high-frequency general Chinese characters across all pinyin initials
    text = (
        "的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经十三之进着等部度家电力里如水化高自二理起小物现实加量都两体制机当使点从业本去把性好应开它合还因由其些然前外天政四日那社义事平形相全表间样与关各重新线内数正心反你明看原又么利比或但质气第向道命此变条只没结解问意建月公无系军很情者最立代想已通并提直题党程展五果料象员革位入常文总次品式活设及管特件长求老头基资边流路级少图山统接知较将组见计别她手角期根论运农指几九区强放决西被干做必战先回则任取据处队南给色光门即保治北造百规热领七海口东导器压志世金增争济阶油思术极交受联什认六共权收证改清己美再采转更单风切打白教速花带安场身车例真务具万每目至达走积示议声报斗完类八离华名确才科张信马节话米整空元况今集温传土许步群广石记需段研界拉林律叫且究观越织装影算低持音众书布复容儿须际商非验连断深难近矿千周委素技备半办青省列习响约支般史感劳便团往酸历市克何除消构府称太准精值号率族维划选标写存候毛亲快效斯院查江型眼王按格养易置派层片始却专状育厂京识适属圆包火住调满县局照参红细引听该铁价严"
        "龙飞双亚微尔找阳网刚环亮黑黄蓝绿红紫灰棕褐浅深厚薄轻重硬软冷热暖凉寒冻湿燥乾旱涝洪灾风雪雨霜雾露云雷电阴晴"
        "春夏季秋冬晨昏昼夜早晚昨今明古昔久暂瞬永恒频偶常罕普特独孤群聚散合离分拆合并连断续延缩增减升降高低长短宽窄"
        "南北东西中旁侧周邻近远内外交错偏斜正垂直平曲折陡缓险峻平旷川谷坡岭峰峦峡滩洲坝堤岸渠塘池湖沼泉井溪涧江河海"
        "林木树枝叶根茎花果籽苗株棵片丛林带冠郁闭疏密凋落枯荣青翠葱郁荒秃裸露沙土石岩砾泥黏壤肥瘠酸碱盐渍蚀崩塌滑"
        "农牧渔猎耕播栽植伐砍采割牧放养育保护治理修复绿化造林退耕封山育林护林巡山防火防虫病害监测评估核查审稿复核签发"
        "交接归档台账档案证据依据结论判据阈值基线偏差对照样本对照期随访缺测未定达线首达回升回落降绿持续稳定恢复退化恶化"
        "因果归因机制过程模型算法随机森林回归预测误差精度偏差均方根绝对误差相关系数样本量显著性置信区间"
    )
    return set(text)


def gb2312_balanced_subset(exclude: set[str], limit: int = 450) -> set[str]:
    """Select an evenly spaced slice of GB2312 Level-1 Hanzi across all pinyin bands."""
    pool: list[str] = []
    for row in range(0xB0, 0xD8):
        for col in range(0xA1, 0xFF):
            if row == 0xD7 and col >= 0xFA:
                continue
            try:
                ch = bytes([row, col]).decode("gb2312")
            except UnicodeDecodeError:
                continue
            if ch not in exclude:
                pool.append(ch)
    if len(pool) <= limit:
        return set(pool)
    step = len(pool) / limit
    return {pool[int(i * step)] for i in range(limit)}


def base_ui_symbols() -> set[str]:
    chars: set[str] = set()
    for cp in range(0x0020, 0x007F):
        chars.add(chr(cp))
    for cp in range(0x00A0, 0x0100):
        chars.add(chr(cp))
    extra = (
        "①②③④⑤⑥⑦⑧⑨⑩"
        "−×÷±≤≥≠≈∞°℃㎡²³₀₁₂₃₄₅₆₇₈₉%‰"
        "·—–…→←↑↓↔•"
        "、。，；：？！“”‘’（）【】《》「」『』〔〕〈〉"
        "金沙江流域森林生态智能评估石鼓奔子栏木里溪洛渡盐源岗拖绥江屏山丽江攀枝花元谋昭通宜宾"
        "黏粒壤土坡向海拔偏干缺测未定首达降绿回升达线归因退化复核签发交接"
        "试用模拟卡点原话匿名角色缺陷修复字段级一致率拒答编造时延台账简报"
    )
    chars.update(extra)
    return chars


def repo_text_chars(root: Path) -> set[str]:
    chars: set[str] = set()
    scan_dirs = [root / "src", root / "server", root / "public"]
    allowed_ext = {".ts", ".tsx", ".css", ".html", ".json", ".md", ".txt"}
    for base in scan_dirs:
        if not base.exists():
            continue
        for path in base.rglob("*"):
            if not path.is_file() or path.suffix.lower() not in allowed_ext:
                continue
            if path.stat().st_size > 2_000_000:
                continue
            try:
                chars.update(path.read_text(encoding="utf-8", errors="ignore"))
            except OSError:
                pass
    index_html = root / "index.html"
    if index_html.exists():
        chars.update(index_html.read_text(encoding="utf-8", errors="ignore"))
    data_dir = root / "data"
    if data_dir.exists():
        for path in data_dir.glob("*.json"):
            if path.stat().st_size <= 1_500_000:
                try:
                    chars.update(path.read_text(encoding="utf-8", errors="ignore"))
                except OSError:
                    pass
    return {c for c in chars if ord(c) >= 0x20}


def build_subset(
    source: Path,
    weight: int,
    out_path: Path,
    unicodes: set[int],
    *,
    flavor: str | None = "woff2",
    gzip_out: bool = False,
) -> int:
    font = TTFont(str(source))
    static_font = instantiateVariableFont(font, {"wght": float(weight)}, inplace=False)
    name_table = static_font["name"]
    subfamily = "Bold" if weight >= 700 else "Regular"
    ps_name = f"NotoSansSC-{subfamily}"
    for record in name_table.names:
        if record.nameID in (1, 16):
            record.string = "Noto Sans SC".encode(record.getEncoding(), errors="replace")
        elif record.nameID in (2, 17):
            record.string = subfamily.encode(record.getEncoding(), errors="replace")
        elif record.nameID == 4:
            record.string = f"Noto Sans SC {subfamily}".encode(record.getEncoding(), errors="replace")
        elif record.nameID == 6:
            record.string = ps_name.encode(record.getEncoding(), errors="replace")

    buf = BytesIO()
    static_font.save(buf)
    buf.seek(0)
    instantiated = TTFont(buf)

    options = subset.Options()
    options.flavor = flavor
    options.hinting = False
    options.layout_features = ["kern", "liga"]
    options.name_IDs = ["*"]
    options.drop_tables += ["DSIG", "BASE", "vhea", "vmtx", "STAT"]

    subsetter = subset.Subsetter(options=options)
    subsetter.populate(unicodes=sorted(unicodes))
    subsetter.subset(instantiated)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    if gzip_out:
        ttf_buf = BytesIO()
        instantiated.save(ttf_buf)
        compressed = gzip.compress(ttf_buf.getvalue(), compresslevel=9, mtime=0)
        out_path.write_bytes(compressed)
    else:
        instantiated.save(str(out_path))
    return out_path.stat().st_size


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate static Noto Sans SC woff2 and gzipped TTF subsets.")
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--ttf-gz", action="store_true", help="Also generate NotoSansSC-Regular.ttf.gz (<= 450 KiB).")
    parser.add_argument("--only-ttf-gz", action="store_true", help="Only generate NotoSansSC-Regular.ttf.gz.")
    args = parser.parse_args()

    if not args.source.exists():
        raise SystemExit(f"Source font not found: {args.source}")

    core = base_ui_symbols() | repo_text_chars(ROOT) | common_modern_hanzi()
    chars = core | gb2312_balanced_subset(core, limit=450)
    unicodes = {ord(c) for c in chars if ord(c) >= 0x20}
    print(f"Subsetting {len(unicodes)} Unicode codepoints from {args.source}...")

    if not args.only_ttf_gz:
        targets = [
            (400, args.out_dir / "NotoSansSC-Regular.woff2"),
            (700, args.out_dir / "NotoSansSC-Bold.woff2"),
        ]
        for weight, out_path in targets:
            size = build_subset(args.source, weight, out_path, unicodes, flavor="woff2", gzip_out=False)
            print(f"Wrote {out_path} ({size / 1024:.1f} KiB)")

    if args.ttf_gz or args.only_ttf_gz:
        ttf_gz_path = args.out_dir / "NotoSansSC-Regular.ttf.gz"
        size = build_subset(args.source, 400, ttf_gz_path, unicodes, flavor=None, gzip_out=True)
        print(f"Wrote {ttf_gz_path} ({size / 1024:.1f} KiB)")
        if size > 450 * 1024:
            raise SystemExit(f"Compressed TTF exceeds 450 KiB limit: {size} bytes")


if __name__ == "__main__":
    main()
