# Pebble appstore listing — Spot Price Finland

Listing material for the Pebble appstore. **Plugin** listing: no watch UI of its own.

| File | Field |
|---|---|
| `title.txt` | Listing title |
| `description.txt` | Listing description (EN) |
| `source_url.txt` | Source code URL |
| `release_notes/v<version>.txt` | Release notes of that version |

## Icons

`icon-144.png` (large) and `icon-80.png` (small): the black ⚡ of Menlo, the macOS terminal font,
rendered at 400 px, cropped, scaled with LANCZOS to 84 % of the icon and centred on an opaque white
square:

```sh
python3 -I -c "
from PIL import Image, ImageDraw, ImageFont
font = ImageFont.truetype('/System/Library/Fonts/Menlo.ttc', 400)
im = Image.new('L', (600, 600), 0)
ImageDraw.Draw(im).text((300, 300), '\u26a1', font=font, fill=255, anchor='mm')
im = im.crop(im.getbbox())
w, h = im.size; side = max(w, h)
sq = Image.new('L', (side, side), 0); sq.paste(im, ((side - w) // 2, (side - h) // 2))
for s in (144, 80):
    pad = round(s * 0.08)
    mask = sq.resize((s - 2 * pad, s - 2 * pad), Image.LANCZOS)
    bg = Image.new('RGB', (s, s), (255, 255, 255))
    bg.paste((0, 0, 0), (pad, pad), mask)
    bg.save(f'appstore/icon-{s}.png')
"
```

## Publishing

`scripts/publish.sh` (or `make publish ARGS='...'`) runs the tests and `pebble publish
--non-interactive`, which builds and uploads the `.pbw`. `pebble login` first. On the first
publish it creates the listing from the files here and needs `--category SLUG`; later it only
uploads a new release. Pass `--is-published` (else the release is hidden); `--dry-run` prints the
command. The version is `package.json`'s `version`, and each release needs
`release_notes/v<version>.txt`.
