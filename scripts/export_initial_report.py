from __future__ import annotations

import html
import os
import re
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import BaseDocTemplate, Frame, PageTemplate, Paragraph, Spacer, Table, TableStyle, KeepTogether, PageBreak


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "docs" / os.environ.get("ALLIANCE_REPORT_SOURCE", "联盟平台完整初版导出报告.md")
TARGET = ROOT / "docs" / os.environ.get("ALLIANCE_REPORT_TARGET", "联盟平台完整初版导出报告.pdf")


def safe(text: str) -> str:
    text = html.escape(text, quote=False)
    text = re.sub(r"`([^`]+)`", r"<font name='Mono'>\1</font>", text)
    text = re.sub(r"\*\*([^*]+)\*\*", r"<b>\1</b>", text)
    return text


def parse_table(lines: list[str]) -> tuple[list[str], list[list[str]]]:
    rows = [[cell.strip() for cell in line.strip().strip("|").split("|")] for line in lines]
    header = rows[0]
    data = [row for row in rows[2:] if not all(set(cell) <= {"-", ":", " "} for cell in row)]
    return header, data


def build_story(text: str, styles: dict[str, ParagraphStyle]):
    story = []
    lines = text.splitlines()
    paragraph: list[str] = []
    index = 0
    in_code = False

    def flush() -> None:
        if paragraph:
            body = " ".join(part.strip() for part in paragraph).strip()
            if body:
                story.append(Paragraph(safe(body), styles["body"]))
                story.append(Spacer(1, 2.2 * mm))
            paragraph.clear()

    while index < len(lines):
        line = lines[index]
        if line.strip().startswith("```"):
            flush()
            in_code = not in_code
            index += 1
            continue
        if in_code:
            story.append(Paragraph(safe(line), styles["code"]))
            index += 1
            continue
        if not line.strip():
            flush()
            index += 1
            continue
        heading = re.match(r"^(#{1,3})\s+(.*)$", line.strip())
        if heading:
            flush()
            level = len(heading.group(1))
            style_name = "h1" if level == 1 else "h2" if level == 2 else "h3"
            story.append(Paragraph(safe(heading.group(2)), styles[style_name]))
            index += 1
            continue
        if line.strip().startswith("- ") or re.match(r"^\d+\.\s+", line.strip()):
            flush()
            items = []
            while index < len(lines):
                current = lines[index].strip()
                if current.startswith("- "):
                    items.append("• " + current[2:])
                elif re.match(r"^\d+\.\s+", current):
                    items.append(current)
                else:
                    break
                index += 1
            for item in items:
                story.append(Paragraph(safe(item), styles["bullet"]))
            story.append(Spacer(1, 1.5 * mm))
            continue
        if line.count("|") >= 2 and index + 1 < len(lines) and "|" in lines[index + 1]:
            flush()
            table_lines = []
            while index < len(lines) and lines[index].count("|") >= 2:
                table_lines.append(lines[index])
                index += 1
            header, data = parse_table(table_lines)
            table_data = [[Paragraph(f"<b>{safe(cell)}</b>", styles["table"]) for cell in header]]
            table_data.extend([[Paragraph(safe(cell), styles["table"]) for cell in row] for row in data])
            widths = [170 * mm / max(len(header), 1)] * len(header)
            table = Table(table_data, colWidths=widths, repeatRows=1)
            table.setStyle(TableStyle([
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#302B2A")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.HexColor("#FFD18C")),
                ("BACKGROUND", (0, 1), (-1, -1), colors.HexColor("#F9F5F1")),
                ("GRID", (0, 0), (-1, -1), .35, colors.HexColor("#CFC4BD")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 4),
                ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ]))
            story.append(KeepTogether(table))
            story.append(Spacer(1, 3 * mm))
            continue
        paragraph.append(line)
        index += 1
    flush()
    return story


def footer(canvas, doc):
    canvas.saveState()
    canvas.setFont("Deng", 8)
    canvas.setFillColor(colors.HexColor("#756A64"))
    canvas.drawString(18 * mm, 12 * mm, "万事屋联盟平台 · 初稿完整版交付报告")
    canvas.drawRightString(A4[0] - 18 * mm, 12 * mm, f"第 {doc.page} 页")
    canvas.restoreState()


def main():
    pdfmetrics.registerFont(TTFont("Deng", r"C:\Windows\Fonts\Deng.ttf"))
    pdfmetrics.registerFont(TTFont("DengB", r"C:\Windows\Fonts\Dengb.ttf"))
    pdfmetrics.registerFont(TTFont("Mono", r"C:\Windows\Fonts\consola.ttf"))
    styles = getSampleStyleSheet()
    for name, style in {
        "report_h1": ParagraphStyle("report_h1", parent=styles["Title"], fontName="DengB", fontSize=21, leading=28, textColor=colors.HexColor("#211C1A"), spaceBefore=6 * mm, spaceAfter=4 * mm),
        "report_h2": ParagraphStyle("report_h2", parent=styles["Heading2"], fontName="DengB", fontSize=15, leading=21, textColor=colors.HexColor("#914E22"), spaceBefore=4 * mm, spaceAfter=2.5 * mm),
        "report_h3": ParagraphStyle("report_h3", parent=styles["Heading3"], fontName="DengB", fontSize=12.5, leading=18, textColor=colors.HexColor("#352A27"), spaceBefore=3 * mm, spaceAfter=1.5 * mm),
        "body": ParagraphStyle("body", parent=styles["BodyText"], fontName="Deng", fontSize=10.5, leading=17, textColor=colors.HexColor("#302A28"), wordWrap="CJK"),
        "bullet": ParagraphStyle("bullet", parent=styles["BodyText"], fontName="Deng", fontSize=10.2, leading=16, leftIndent=5 * mm, firstLineIndent=-3 * mm, textColor=colors.HexColor("#302A28"), wordWrap="CJK"),
        "code": ParagraphStyle("code", parent=styles["Code"], fontName="Mono", fontSize=8, leading=11, backColor=colors.HexColor("#F2ECE7"), borderPadding=3, wordWrap="CJK"),
        "table": ParagraphStyle("table", parent=styles["BodyText"], fontName="Deng", fontSize=9.2, leading=12, textColor=colors.HexColor("#302A28"), wordWrap="CJK"),
    }.items():
        styles.add(style)
    story = [Spacer(1, 25 * mm), Paragraph("万事屋联盟平台", ParagraphStyle("cover", fontName="DengB", fontSize=34, leading=44, alignment=TA_CENTER, textColor=colors.HexColor("#211C1A"))), Spacer(1, 5 * mm), Paragraph("初稿完整版交付报告", ParagraphStyle("cover2", fontName="DengB", fontSize=21, leading=29, alignment=TA_CENTER, textColor=colors.HexColor("#914E22"))), Spacer(1, 10 * mm), Paragraph("失序之地中立服务与制造联盟平台", ParagraphStyle("cover3", fontName="Deng", fontSize=13, leading=19, alignment=TA_CENTER, textColor=colors.HexColor("#645650"))), Spacer(1, 14 * mm), Paragraph("版本 1.0 · 2027-01-01", ParagraphStyle("cover4", fontName="Deng", fontSize=11, leading=16, alignment=TA_CENTER, textColor=colors.HexColor("#78685F"))), Spacer(1, 32 * mm), PageBreak()]
    story.extend(build_story(SOURCE.read_text(encoding="utf-8"), styles))
    doc = BaseDocTemplate(str(TARGET), pagesize=A4, rightMargin=18 * mm, leftMargin=18 * mm, topMargin=17 * mm, bottomMargin=19 * mm, title="万事屋联盟平台初稿完整版交付报告", author="Codex")
    frame = Frame(doc.leftMargin, doc.bottomMargin, doc.width, doc.height, id="normal")
    doc.addPageTemplates([PageTemplate(id="main", frames=frame, onPage=footer)])
    doc.build(story)
    print(TARGET)


if __name__ == "__main__":
    main()

