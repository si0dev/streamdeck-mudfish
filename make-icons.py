from PIL import Image, ImageDraw
from pathlib import Path
root=Path(__file__).parent/'com.hanamehalio.mudfishvpn.sdPlugin'/'imgs'
def generate(name,size,bg,kind,art=True):
 for scale,suffix in [(1,''),(2,'@2x')]:
  im=Image.new('RGBA',(size*scale,size*scale),bg)
  d=ImageDraw.Draw(im)
  s=size*scale
  fg='#dff5ff'; muted='#89cbe2'
  def pt(x,y):return (round(x*s/100),round(y*s/100))
  if art:
   if kind=='power':
    d.arc([pt(24,24),pt(76,76)],-56,236,fill=fg,width=max(1,s//10))
    d.line([pt(50,16),pt(50,49)],fill=fg,width=max(1,s//10))
   elif kind=='server':
    for y in (29,55):
     d.rounded_rectangle([pt(20,y),pt(80,y+17)],radius=max(1,s//12),outline=fg,width=max(1,s//17))
     d.ellipse([pt(26,y+5),pt(34,y+12)],fill=muted)
   else:
    d.line([pt(22,68),pt(43,39),pt(72,55),pt(83,29)],fill=fg,width=max(1,s//12),joint='curve')
    for x,y in [(22,68),(43,39),(72,55),(83,29)]:
     d.ellipse([pt(x-6,y-6),pt(x+6,y+6)],fill=muted)
  im.save(root/(name+suffix+'.png'))
generate('plugin',72,'#183440','relay')
generate('category',28,'#183440','relay')
for k,kind in [('toggle','power'),('server','server'),('relay','relay')]:
 generate(k+'-icon',20,(0,0,0,0),kind)
 generate(k+'-key',72,'#222d32',kind,k=='relay')
for name,color in [('on','#17623b'),('off','#373c41'),('wait','#344e6a'),('warn','#695020'),('error','#762d30')]:generate(name,72,color,'',False)

# Draw on a larger canvas and downsample for smooth 1× and Retina edges.
def graphic(name,size,bg,fg,kind,warning=False):
 for scale,suffix in [(1,''),(2,'@2x')]:
  side=size*scale*4
  im=Image.new('RGBA',(side,side),(0,0,0,0))
  d=ImageDraw.Draw(im)
  def px(n):return round(n*(side-1)/72)
  def box(a,b,c,e):return tuple(map(px,(a,b,c,e)))
  def line(coords,color,w):
   pts=[(px(x),px(y)) for x,y in coords]
   d.line(pts,fill=color,width=max(1,px(w)),joint='curve')
   r=w/2
   for x,y in (coords[0],coords[-1]):
    d.ellipse(box(x-r,y-r,x+r,y+r),fill=color)
  d.rounded_rectangle((0,0,side-1,side-1),radius=px(12),fill=bg)
  if kind=='power':
   d.ellipse(box(8,8,64,64),outline=fg+'44',width=max(1,px(1)))
   d.arc(box(16,16,56,56),-55,235,fill=fg,width=max(1,px(6)))
   line([(36,13),(36,33)],fg,6)
   if warning:
    d.ellipse(box(49,46,67,64),fill=bg,outline=fg,width=max(1,px(1.5)))
    line([(58,50),(58,55)],fg,2)
    d.ellipse(box(57,58,59,60),fill=fg)
  else:
   d.ellipse(box(15,10,57,52),outline=fg,width=max(1,px(5)))
   d.ellipse(box(23,18,49,44),outline=fg+'90',width=max(1,px(2)))
   line([(31,31),(41,31)],fg,3)
   line([(36,26),(36,36)],fg,3)
  im.resize((size*scale,size*scale),Image.Resampling.LANCZOS).save(root/(name+suffix+'.png'))

power=[
 ('on','#0F5F35','#7CFFB2'),('off','#2B3035','#8C949C'),
 ('wait','#3A2F12','#FFC857'),('warn','#3A1414','#FF8585'),('login','#12304A','#8BD5FF'),
 ('toggle-key','#2B3035','#8C949C')
]
for name,bg,fg in power:graphic(name,72,bg,fg,'power',name=='warn')
graphic('toggle-icon',20,'#2B3035','#8C949C','power')
graphic('credit-icon',20,'#143F3F','#FFE19A','coin')
graphic('credit-key',72,'#143F3F','#FFE19A','coin')

# New traffic art only: slate card with a pulse line and two traffic dots.
def traffic_art(name):
 for side,suffix in [(144,''),(288,'@2x')]:
  canvas=side*3
  tint=Image.new('RGBA',(canvas,canvas))
  td=ImageDraw.Draw(tint)
  for y in range(canvas):
   rgb=tuple(round(a+(b-a)*y/(canvas-1)) for a,b in zip((30,37,52),(23,28,40)))
   td.line((0,y,canvas,y),fill=(*rgb,255))
  mask=Image.new('L',(canvas,canvas)); md=ImageDraw.Draw(mask)
  def px(n):return round(n*canvas/144)
  def box(*coords):return tuple(map(px,coords))
  md.rounded_rectangle(box(2,2,142,142),radius=px(16),fill=255)
  tint.putalpha(mask)
  d=ImageDraw.Draw(tint)
  d.rounded_rectangle(box(2,2,141.5,141.5),radius=px(16),outline='#334155',width=px(1))
  d.rounded_rectangle(box(25,46,119,98),radius=px(10),fill='#131823',outline='#263042',width=px(2))
  nodes=[(33,75),(49,75),(58,60),(72,85),(84,66),(109,66)]
  d.line([box(x,y) for x,y in nodes],fill='#7FE3A3',width=px(5),joint='curve')
  for x,y in [nodes[0],nodes[-1]]:d.ellipse(box(x-2.5,y-2.5,x+2.5,y+2.5),fill='#7FE3A3')
  d.ellipse(box(53,110,62,119),fill='#93C5FD')
  d.ellipse(box(82,110,91,119),fill='#C4B5FD')
  tint.resize((side,side),Image.Resampling.LANCZOS).save(root/(name+suffix+'.png'))
traffic_art('traffic-icon')
traffic_art('traffic-key')
