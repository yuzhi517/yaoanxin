"""Build a small identity-only index from the 2022 public table. Requires pdfplumber.
Source https://file.smejs.cn/group1/M00/01/8E/rBIAAWI4Mh6AL88uAHWEWtmBH7w054.pdf
"""
import csv
import hashlib
from pathlib import Path
import re
import sys

import pdfplumber

SHA256 = "01024a028656685d6056bf61069f3d9aae9351b5161d988a8520bf0ae70641c4"
# 课程演示只抽取常见名称对应的登记信息。表中没有商品条码。
NAMES = set("""
布洛芬缓释胶囊 布洛芬片 布洛芬混悬液 对乙酰氨基酚片 对乙酰氨基酚混悬液
维生素C片 维生素B1片 维生素B2片 维生素B6片 维生素E软胶囊 复合维生素B片
氯雷他定片 盐酸西替利嗪片 蒙脱石散 口服补液盐散(Ⅲ) 双歧杆菌三联活菌胶囊
阿莫西林胶囊 头孢克肟胶囊 阿奇霉素片 阿司匹林肠溶片 硝苯地平控释片
苯磺酸氨氯地平片 盐酸二甲双胍片 阿卡波糖片 阿托伐他汀钙片
奥美拉唑肠溶胶囊 铝碳酸镁咀嚼片 碳酸钙D3片 葡萄糖酸钙口服溶液
红霉素软膏 莫匹罗星软膏 炉甘石洗剂 开塞露(含甘油) 氯化钠滴眼液
""".split())


def build(path):
    if hashlib.sha256(path.read_bytes()).hexdigest() != SHA256:
        raise ValueError("目录版本不符，请检查原文件")
    entries = {}
    with pdfplumber.open(path) as doc:
        for page in doc.pages:
            for cells in page.extract_table({"text_y_tolerance": 1}) or []:
                if len(cells) != 18:
                    continue
                row = [(value or "").replace("\n", "").strip() for value in cells]
                name, approval, maker = row[5], row[14], row[15]
                if name not in NAMES or not re.fullmatch(r"国药准字[HSZ]\d{8}", approval):
                    continue
                if not row[0].isdigit() or not re.fullmatch(r"[\u4e00-\u9fff()（）·]+(?:公司|药厂)", maker):
                    continue
                entries.setdefault(approval, set()).add((name, maker))
            page.close()
    target = Path(__file__).resolve().parents[1] / "server" / "registrations.csv"
    with target.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream, lineterminator="\n")
        writer.writerow(("approval_no", "generic_name", "manufacturer"))
        for approval, records in sorted(entries.items()):
            if len(records) == 1:
                writer.writerow((approval, *next(iter(records))))
    print(target, sum(len(s) == 1 for s in entries.values()))


if __name__ == "__main__":
    build(Path(sys.argv[1]))
