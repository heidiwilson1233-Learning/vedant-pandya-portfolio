import json,os,re,sys
ROOT=os.path.dirname(os.path.abspath(__file__))
cat=json.load(open(f'{ROOT}/data/catalog.json')); assert len(cat)==15, len(cat)
assert not any(b['slug']=='ai-for-small-business' for b in cat)
lib=open(f'{ROOT}/index.html').read()
assert '<h1>Ebooks</h1>' in lib and lib.count('bookTile')>=15
for seg in ['All','AI Engineering','Business','Beginner','Advanced']: assert f'data-seg="{seg}"' in lib
assert 'ai-for-small-business' not in lib and 'Buy on Amazon' not in lib
for b in cat:
    d=open(f"{ROOT}/{b['slug']}/index.html").read(); assert b['title'] in d and 'Chapters' in d and 'Who it' in d
    s=open(f"{ROOT}/{b['slug']}/sample/index.html").read(); assert 'reader.js' in s
    sample=json.load(open(f'{ROOT}/data/samples/{b["slug"]}.json')); assert 1<=len(sample['screens'])<=12
    assert os.path.exists(ROOT+b['cover'].replace('/workshop/ebooks',''))
print('PASS 15 books, library/detail/sample/catalog/covers, no Small Business, no Buy on Amazon')
