"""Build limited public samples from the private catalog. Requires openpyxl, python-pptx, pypdf, Pillow and pdftoppm."""
import hashlib, io, json, sqlite3, subprocess
from pathlib import Path
from openpyxl import load_workbook
from pptx import Presentation
from pypdf import PdfReader
from PIL import Image, ImageDraw, ImageFilter, ImageFont
from concurrent.futures import ThreadPoolExecutor
import textwrap

root = Path(__file__).resolve().parents[1]
out = root / 'public' / 'samples'
out.mkdir(exist_ok=True)
db = sqlite3.connect(':memory:')
for f in sorted((root/'migrations').glob('*.sql')):
    db.executescript(f.read_text(encoding='utf8'))
db.executescript((root/'.wrangler/catalog.sql').read_text(encoding='utf8'))
samples = {}
sheets = {}
jobs = []
def locked(key, index, image):
    # Destroy detail before encoding. Never deliver recoverable source pixels.
    image = image.convert('RGB').resize((42,30)).resize((336,240),Image.Resampling.BICUBIC)
    image.filter(ImageFilter.GaussianBlur(6)).save(out/f'{key}-{index}.webp', quality=72)

def pdf_sample(key, data, pages):
    import tempfile
    with tempfile.TemporaryDirectory() as temp:
        prefix = Path(temp)/'page'
        subprocess.run(['pdftoppm','-q','-f','2','-l','5','-scale-to-x','1100','-scale-to-y','-1','-png','-',str(prefix)],input=data,check=True)
        paths = sorted(Path(temp).glob('page-*.png'))
        assert len(paths) == 4
        for i,path in enumerate(paths):
            with Image.open(path) as image:
                if i == 0:
                    height = image.height * min(pages,10) // 10
                    image.crop((0,0,image.width,height)).save(out/(key+'.webp'),quality=86)
                else:
                    locked(key,i,image)

for key, kind in db.execute('SELECT id,item_type FROM pack_items'):
    data = b''.join(row[0] for row in db.execute('SELECT data FROM pack_item_chunks WHERE item_id=? ORDER BY chunk_index',(key,)))
    stream = io.BytesIO(data)
    if kind == 'xlsx':
        book = load_workbook(stream, data_only=True)
        sheet = book.worksheets[1]
        count = sum(isinstance(row[0],int) for row in sheet.values)
        assert [sheet.cell(i,1).value for i in range(6,10)] == [1,2,3,4]
        def rgb(color, default):
            return '#' + color.rgb[-6:] if color and color.type=='rgb' else default
        sheets[key] = dict(tabs=book.sheetnames, widths=[sheet.column_dimensions[c.column_letter].width for c in sheet[5]],
            rows=[[dict(text=c.value, bold=c.font.bold, align=c.alignment.horizontal,
                        ink=rgb(c.font.color,'#222222'), fill=rgb(c.fill.fgColor,'white') if c.fill.patternType else 'white')
                   for c in row] for row in sheet.iter_rows(min_row=5,max_row=9)])
        samples[key] = dict(label=f'{count} checkpoints',src='/samples/'+key+'.webp',shown=4)
    elif kind == 'pptx':
        slides = Presentation(stream).slides
        for i,slide in enumerate(list(slides)[1:5]):
            text = [s.text.strip() for s in slide.shapes if getattr(s,'text','').strip()]
            if not i:
                samples[key] = dict(label=f'{len(slides)} slides', heading=text[0], lines=text[1].splitlines()[:2])
            else:
                image = Image.new('RGB',(672,480),'#32144d')
                draw = ImageDraw.Draw(image)
                font = ImageFont.truetype('C:/Windows/Fonts/Nirmala.ttf',22)
                draw.text((32,30),text[0],font=font,fill='#ffda84')
                draw.multiline_text((32,100),'\n'.join(textwrap.wrap(' '.join(text[1:]),48)),font=font,fill='white',spacing=12)
                locked(key,i,image)
    elif kind == 'pdf':
        pages = len(PdfReader(stream).pages)
        assert pages >= 5
        jobs.append((key,data,pages))
        samples[key] = dict(label=f'{pages} pages', src='/samples/'+key+'.webp')
    if kind in ('pdf','pptx'):
        samples[key]['locked'] = [f'/samples/{key}-{i}.webp' for i in range(1,4)]
# Screenshot only the allowed rows. The original workbook never enters the browser.
subprocess.run(['node',str(root/'scripts/render-sheets.cjs')],input=json.dumps(sheets).encode(),check=True)
with ThreadPoolExecutor(max_workers=4) as pool:
    list(pool.map(lambda args: pdf_sample(*args), jobs))
for f in (root/'private/wall-signs').glob('*.png'):
    samples[hashlib.sha256(f.read_bytes()).hexdigest()[:24]] = dict(label='3 languages',src='/wall-signs/'+('locked-' if int(f.stem)>2 else '')+f.stem+'.webp')
assert len(samples)==58
(out/'index.json').write_text(json.dumps(samples,ensure_ascii=False,indent=2),encoding='utf8')
