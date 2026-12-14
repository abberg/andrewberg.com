import json, sys, os, urllib.request, urllib.parse
def get(u): return json.load(urllib.request.urlopen(u, timeout=30))
items = [l.split('|') for l in open('debris.txt').read().strip().splitlines()]
for name, q, want in items:
    res = get('https://nvidia-simready-central.hf.space/search?' + urllib.parse.urlencode({'description': q, 'limit': 10}))
    hit = next((r['url'] for r in res if want in r['url']), None)
    if not hit: print('MISS', name); continue
    path = hit.split('/datasets/')[1]
    repo = '/'.join(path.split('/')[:2]); rest = path.split('/blob/')[1]
    rev, fpath = rest.split('/', 1)
    pkg = fpath.split('/')[0]
    tree = get(f'https://huggingface.co/api/datasets/{repo}/tree/{rev}/{pkg}?recursive=true')
    files = [f for f in tree if f['type']=='file' and '/.thumbs/' not in f['path'] and '/.metadata/' not in f['path'] and not f['path'].endswith('.mdl')]
    size = sum(f.get('size',0) for f in files)
    for f in files:
        dst = os.path.join('debris', name, f['path'])
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        if not os.path.exists(dst):
            urllib.request.urlretrieve(f'https://huggingface.co/datasets/{repo}/resolve/{rev}/{urllib.parse.quote(f["path"])}', dst)
    print(f'{name}\t{repo}\t{rev[:8]}\t{fpath}\t{size/1e6:.1f}MB')
    with open('debris_sources.tsv','a') as o: o.write(f'{name}\t{repo}\t{rev}\t{fpath}\n')
