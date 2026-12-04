from pathlib import Path
from PIL import Image, ImageDraw

root = Path(__file__).resolve().parent.parent / 'assets'
root.mkdir(exist_ok=True)
raw_path = root / 'muse-mobile-raw.png'
src_path = raw_path if raw_path.exists() else (root / 'icon.png')

raw = Image.open(src_path).convert('RGBA')
size = 1024
pad = 24
inner_size = size - 2 * pad
radius = int(inner_size * 0.225)

inner = raw.resize((inner_size, inner_size), Image.Resampling.LANCZOS)
mask = Image.new('L', (size, size), 0)
ImageDraw.Draw(mask).rounded_rectangle((pad, pad, size - pad, size - pad), radius=radius, fill=255)

canvas = Image.new('RGBA', (size, size), (0, 0, 0, 0))
canvas.paste(inner, (pad, pad))
canvas.putalpha(mask)

icon256 = canvas.resize((256, 256), Image.Resampling.LANCZOS)
icon256.save(root / 'icon.png', format='PNG')
canvas.save(
    root / 'icon.ico',
    format='ICO',
    sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
)
if raw_path.exists():
    raw_path.unlink()
print('ICON_GENERATED_OK', icon256.size, (root / 'icon.ico').stat().st_size)
