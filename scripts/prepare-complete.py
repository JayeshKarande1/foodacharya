"""Generate the private complete package after preparing the four source packs."""
from pathlib import Path
import hashlib
import re
import time

root = Path(__file__).resolve().parents[1]
catalog = root / '.wrangler' / 'catalog.sql'
output = catalog.with_name('complete.sql')
titles = [
    'Handwashing and sanitization', 'Protective clothing and PPE',
    'Jewelry and personal items', 'Illness, cuts and bandages',
    'Foreign body prevention', 'Cross-contamination and tools',
    'Cleaning and chemical safety', 'Temperature and cold storage',
    'Food storage and FIFO', 'Pest control and waste',
]
now = int(time.time() * 1000)
sql = [f"""INSERT OR IGNORE INTO packs VALUES('complete','complete','Complete food safety package',
'All 48 checklists, guides and training files plus 10 printable wall signs in English, Hindi and Marathi.',
0,NULL,0,{now},{now});"""]

# Copy only the original catalog files. Independent rows preserve previous purchases
# even if an administrator later removes a file from an individual pack.
ids = re.findall(r"INSERT OR IGNORE INTO pack_items VALUES\('([0-9a-f]{24})'", catalog.read_text(encoding='utf8'))
if len(set(ids)) != 48:
    raise ValueError('Expected the 48 original catalog files')
for item in ids:
    sql.append(f"""INSERT OR IGNORE INTO pack_items
SELECT 'complete-' || id,'complete',title,description,item_type,r2_key,mime_type,file_size,allow_download,sort_order+10,created_at
FROM pack_items WHERE id='{item}';
INSERT OR IGNORE INTO pack_item_chunks
SELECT 'complete-' || item_id,chunk_index,data FROM pack_item_chunks WHERE item_id='{item}';""")

for i, title in enumerate(titles, 1):
    data = (root / 'private' / 'wall-signs' / f'{i}.png').read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    item = 'complete-' + digest[:24]
    sql.append(f"""INSERT OR IGNORE INTO pack_items VALUES('{item}','complete','{title} wall sign',
'English, Hindi and Marathi','image','{digest}','image/png',{len(data)},1,{i},{now});""")
    for j, pos in enumerate(range(0, len(data), 44000)):
        sql.append(f"INSERT OR IGNORE INTO pack_item_chunks VALUES('{item}',{j},X'{data[pos:pos+44000].hex()}');")
output.write_text('\n'.join(sql), encoding='utf8')
print('Prepared', output)
