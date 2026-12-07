"""Compose submission graphics from a genuine local browser capture."""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
SCREEN = ROOT / "artifacts/ui/overview.png"
SYSTEM_FONTS = Path("/System/Library/Fonts/Supplemental")


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    name = "Arial Bold.ttf" if bold else "Arial.ttf"
    return ImageFont.truetype(str(SYSTEM_FONTS / name), size)


def render(name: str, width: int, height: int, headline: tuple[str, ...]) -> None:
    scale = width / 1280
    canvas = Image.new("RGB", (width, height), "#111c30")
    pen = ImageDraw.Draw(canvas)
    tx = round(width * 0.055)
    divider = round(width * 0.405)
    pen.rectangle((divider, 0, width, height), fill="#223a63")
    pen.rounded_rectangle((tx, 54, tx + 183, 84), radius=14, fill="#254884")
    pen.text((tx + 12, 60), "PROOFGRAPH AI", fill="#dce7ff", font=font(17, True))

    text_size = round(55 * scale)
    y = round(height * 0.267)
    for line in headline:
        pen.text((tx, y), line, fill="#ffffff", font=font(text_size, True))
        y += round(text_size * 1.10)
    pen.text((tx, y + 34), "Industrial AI release assurance", fill="#b9caf2", font=font(round(19 * scale)))
    pen.text((tx, height - 61), "CODEGEIST 2026", fill="#8aa3d1", font=font(round(16 * scale), True))

    shot = Image.open(SCREEN).convert("RGB")
    frame_width = width - divider - 47
    frame_height = round(frame_width * shot.height / shot.width)
    left = divider + 24
    top = (height - frame_height) // 2
    pen.rounded_rectangle((left - 6, top - 6, left + frame_width + 6, top + frame_height + 6),
                          radius=10, fill="#7797cb")
    canvas.paste(shot.resize((frame_width, frame_height), Image.Resampling.LANCZOS), (left, top))
    pen.text((left, top + frame_height + 17), "Actual local preview · simulated release evidence",
             fill="#dce7ff", font=font(round(15 * scale)))
    canvas.save(ROOT / "submission" / name)


if __name__ == "__main__":
    render("devpost-cover.png", 1280, 720, ("Every release.", "Every decision.", "Proven."))
    render("youtube-thumbnail.png", 1280, 720, ("Why is this", "AI release", "blocked?"))
