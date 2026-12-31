import subprocess
import runpy, hashlib, pathlib, sys, time, zipfile, io
root = pathlib.Path(__file__).resolve().parents[1]
archive = zipfile.ZipFile(sys.argv[1])
signs = root / 'private' / 'wall-signs'
signs.mkdir(parents=True, exist_ok=True)
out = root / '.wrangler' / 'catalog.sql'
out.parent.mkdir(exist_ok=True)
now = int(time.time()*1000)
catalog = {
 'business-checklists': ('Business audit checklists', '18 Excel checklists covering six business types, including restaurants, bakeries and manufacturers.'),
 'schedule-4': ('Schedule 4 readiness', 'Three printable FDA readiness checklists.'),
 'operations': ('Food safety operations', '24 PDFs covering hygiene, water, pest control, inventory, packaging, invoices, storage and dispatch.'),
 'horeca': ('Schedule 4 training for hospitality', 'Three PowerPoint presentations for hotels, restaurants and catering teams.')
}
types = {'xlsx':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
 'pptx':'application/vnd.openxmlformats-officedocument.presentationml.presentation','pdf':'application/pdf'}
sql=[]
for key,(title,desc) in catalog.items():
 sql.append(f"INSERT OR IGNORE INTO packs VALUES('{key}','{key}','{title}','{desc} Includes English, Hindi and Marathi.',0,NULL,0,{now},{now});")
seen=set()
images=[]
for name in sorted(archive.namelist()):
 if name.endswith('/'): continue
 data=archive.read(name)
 digest=hashlib.sha256(data).hexdigest()
 if digest in seen: continue
 seen.add(digest)
 file=pathlib.PurePosixPath(name)
 ext=file.suffix[1:]
 if ext=='png':
  assert name.startswith('Display food safety sign/') and data.startswith(b'\x89PNG')
  images.append(data)
  continue
 if ext=='pdf': assert data.startswith(b'%PDF')
 else:
  doc=zipfile.ZipFile(io.BytesIO(data))
  assert doc.testzip() is None and not any('vbaProject' in x for x in doc.namelist())
 key={'xlsx':'business-checklists','pptx':'horeca','pdf':'schedule-4' if name.startswith('FDA') else 'operations'}[ext]
 title=file.stem.replace('Foodaacharya','').replace('_FOODAACHARYA','').replace('_',' ').strip().replace("'","''")
 item=digest[:24]
 sql.append(f"INSERT OR IGNORE INTO pack_items VALUES('{item}','{key}','{title}','','{ext}','{digest}','{types[ext]}',{len(data)},1,{len(seen)},{now});")
 for i,pos in enumerate(range(0,len(data),44000)):
  sql.append(f"INSERT OR IGNORE INTO pack_item_chunks VALUES('{item}',{i},X'{data[pos:pos+44000].hex()}');")
assert len(images)==10 and len(seen)==58
for i,data in enumerate(images,1): (signs/f'{i}.png').write_bytes(data)
out.write_text('\n'.join(sql),encoding='utf8')
print(len(sql),'statements',out.stat().st_size)

runpy.run_path(str(root / 'scripts' / 'prepare-complete.py'))
subprocess.run(['node', 'scripts/prepare-previews.mjs'], cwd=root, check=True)
