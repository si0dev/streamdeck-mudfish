"""Validate SVG and data URI samples from the renderer. Reads JSON on stdin."""
import base64
import json
import sys
import xml.etree.ElementTree as ET

ns = '{http://www.w3.org/2000/svg}'
samples = json.load(sys.stdin)
assert len(samples) == 25
for sample in samples:
    svg = sample['svg']
    kind, encoded = sample['canvas'].split(',', 1)
    assert kind == 'data:image/svg+xml;base64'
    assert base64.b64decode(encoded, validate=True).decode() == svg
    root = ET.fromstring(svg)
    w,h=str(sample['width']),str(sample['height'])
    assert root.tag == ns + 'svg' and root.attrib == {'width':w,'height':h,'viewBox':f'0 0 {w} {h}'}
    allowed={'svg','g','rect','circle','text','path','defs','linearGradient','stop','tspan'}
    assert {el.tag[len(ns):] for el in root.iter()} <= allowed
    groups = {g.get('id'): g for g in root.findall(ns+'g')}
    if sample['sample'].startswith('dial'):
        assert set(groups) == ({'vpn','estimate','server','ping','total'} if sample['sample'] in {'dial1','dial7','dial8','dial9'} else {'vpn','apply','server','ping','country'})
    elif sample['sample'].startswith('server'):
        assert set(groups) == ({'country','server','offline'} if sample['sample']=='server3' else {'country','server','ping'})
    elif sample['sample'].startswith('traffic'):
        assert set(groups) == {'traffic-status','traffic-total','traffic-rates','traffic-estimate'}
    else:
        assert set(groups) == {'coin','amount'}
    assert root.find(ns+'rect').get('fill')=='url(#card)'
    assert [i.get('stop-color') for i in root.find(f'{ns}defs/{ns}linearGradient')]==['#1E2534','#171C28']
    for text in root.iter(ns+'text'):
        assert text.get('font-family') == "-apple-system, 'Apple SD Gothic Neo', 'Noto Sans KR', 'Noto Sans CJK KR', sans-serif"
    for el in root.iter():
        assert all('href' not in a and not a.startswith('on') for a in el.attrib)
    if sample['sample']=='dial4':
        assert groups['server'].find(ns+'text').text == "A&B <C> \"D\" 'E'"
    if sample['sample']=='credit4':
        assert groups['amount'].find(ns+'text').text == "A&<>\"'"
    if sample['sample']=='server4':
        assert ''.join(t.text for t in groups['server'].findall(ns+'text')) == "A&B <C>\"D\" 'E'"
print(f'XML parser + UTF-8 Data URI roundtrip: {len(samples)}/{len(samples)}')
