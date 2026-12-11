#!/usr/bin/env python3
"""Verify inputs and produce the installer and source ZIP without npm."""
from pathlib import Path
import json, re, struct, zipfile, sys

ROOT=Path(__file__).resolve().parent
PLUGIN=ROOT/'com.hanamehalio.mudfishvpn.sdPlugin'
NAME=PLUGIN.name.removesuffix('.sdPlugin')
DIST=ROOT/'dist'
DIST.mkdir(exist_ok=True)

def png(path, size):
    b=path.read_bytes()
    assert b[:8]==b'\x89PNG\r\n\x1a\n' and struct.unpack('>II',b[16:24])==(size,size), path
def image(path, size):
    png(PLUGIN/(path+'.png'),size)
    png(PLUGIN/(path+'@2x.png'),size*2)
def inside(a,b):
    x,y,w,h=a
    u,v,p,q=b
    return max(x,u)<min(x+w,u+p) and max(y,v)<min(y+h,v+q)
def manifest_check():
    m=json.loads((PLUGIN/'manifest.json').read_text())
    required={'Name','UUID','Version','Author','Description','Icon','Category','SDKVersion','Software','OS','Nodejs','Actions','CodePath'}
    assert required<=m.keys() and m['SDKVersion']==2 and m['UUID']==NAME
    assert m['Software']['MinimumVersion']=='6.5' and m['Nodejs']['Version']=='20'
    assert m['OS']==[{'Platform':'mac','MinimumVersion':'12'},{'Platform':'windows','MinimumVersion':'10'}]
    image(m['Icon'],72); image(m['CategoryIcon'],28)
    expected={NAME+'.'+x for x in ('toggle','server','relay','credit','traffic')}
    assert {a['UUID'] for a in m['Actions']}==expected
    for a in m['Actions']:
        traffic=a['UUID']==NAME+'.traffic'
        image(a['Icon'],144 if traffic else 20)
        for state in a['States']:image(state['Image'],144 if traffic else 72)
    enc=next(a for a in m['Actions'] if a['Controllers']==['Encoder'])
    js=(PLUGIN/m['CodePath']).read_text()
    pi=(PLUGIN/enc['PropertyInspectorPath']).read_text()
    for k in ('toggle','server','relay','credit','traffic'):assert "BASE+'."+k+"'" in js
    assert NAME+'.relay' in pi
    assert not re.search(r'<(?:script|link)[^>]+(?:src|href)=',pi)
    requires=re.findall(r"require\(['\"]([^'\"]+)['\"]\)",js)
    assert requires and all(s in ('node:http','node:https','node:crypto') for s in requires)
    assert len(re.findall(r'\brequire\s*\(',js))==len(requires)
    forbidden='Bea'+'rer'
    assert not any(forbidden in p.read_text() for p in PLUGIN.rglob('*') if p.suffix in {'.js','.json','.html'})
    for slug in ('on','off','wait','warn','login','error'):image('imgs/'+slug,72)
    assert m['Version']=='1.2.1.0' and enc['Encoder']['layout']=='layouts/dial.json'
    assert {p.name for p in (PLUGIN/'layouts').iterdir()}=={'dial.json'}
    assert 'setFeedbackLayout' not in js and 'name="size"' not in pi
    assert not re.search(r'child_process|\b(?:spawn|exec|execFile)\b|open -a|shell\.openExternal',js)
    items=json.loads((PLUGIN/'layouts/dial.json').read_text())['items']
    assert items==[{'key':'canvas','type':'pixmap','rect':[0,0,200,100]}]
    print('Local validations: manifest, 5 actions, PNG sizes, built-ins only, PI, one 200×100 pixmap passed')

def write_zip(dest,paths):
    with zipfile.ZipFile(dest,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=9) as z:
        for p in sorted(paths):
            i=zipfile.ZipInfo(p.relative_to(ROOT).as_posix(),date_time=(2026,12,10,0,0,0))
            i.compress_type=zipfile.ZIP_DEFLATED
            i.external_attr=0o100644<<16
            z.writestr(i,p.read_bytes())
    with zipfile.ZipFile(dest) as z:
        assert z.testzip() is None
        for p in paths:assert z.read(p.relative_to(ROOT).as_posix())==p.read_bytes()
    print(dest.name, dest.stat().st_size, 'B')

manifest_check()
if '--check' not in sys.argv:
    plugin_files=[p for p in PLUGIN.rglob('*') if p.is_file() and p.name!='.DS_Store']
    write_zip(DIST/'MudfishVPN.streamDeckPlugin',plugin_files)
    extra=[ROOT/'build.py',ROOT/'make-icons.py',*sorted((ROOT/'tests').glob('*.cjs')),*sorted((ROOT/'tests').glob('*.py')),ROOT/'tests'/'svg-fixtures.js',ROOT/'LICENSE',ROOT/'README.md',*sorted((ROOT/'docs').glob('preview-*.png')),*sorted((ROOT/'docs').glob('release-notes-*.md'))]
    write_zip(DIST/'MudfishVPN_source.zip',plugin_files+extra)

