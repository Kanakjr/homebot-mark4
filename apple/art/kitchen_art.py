"""Draws the kitchen's food, fish and groceries, and flattens them for the app.  usage: python3 kitchen_art.py ../HomeBot/Resources/kitchen-art.json

Each picture is SVG here. The app gets one line per shape: fill|stroke|width|opacity|dash|matrix|path, so it needs no SVG reader.
"""
import json, math, random, re, sys
import xml.etree.ElementTree as ET

def side_food(kind, x, y, w):
    r = random.Random(kind); o = []
    if kind in ("chicken","green chicken","lemon chicken"):
        a, b, m = ("#E8743B","#C94F22","#7E2A12") if kind == "chicken" else ("#EBB25C","#C98636","#7E4A14") if kind == "lemon chicken" else ("#8DB04A","#668A2E","#3A5516")
        n = 4; s = w/n
        for i in range(n):
            cx = x+s*(i+.5); h = 27+r.random()*7
            o.append(f'<path d="M{cx-s*.46:.1f} {y} C{cx-s*.5:.1f} {y-h:.1f} {cx-s*.1:.1f} {y-h*1.15:.1f} {cx+s*.15:.1f} {y-h:.1f} C{cx+s*.5:.1f} {y-h*.9:.1f} {cx+s*.5:.1f} {y-4} {cx+s*.45:.1f} {y}z" fill="{b}"></path><path d="M{cx-s*.4:.1f} {y-7} C{cx-s*.42:.1f} {y-h:.1f} {cx-s*.1:.1f} {y-h*1.08:.1f} {cx+s*.13:.1f} {y-h*.94:.1f} C{cx+s*.4:.1f} {y-h*.86:.1f} {cx+s*.4:.1f} {y-12} {cx+s*.36:.1f} {y-9}z" fill="{a}"></path><path d="M{cx-s*.25:.1f} {y-h*.55:.1f}l{s*.16:.1f} {-h*.3:.1f}M{cx:.1f} {y-h*.5:.1f}l{s*.16:.1f} {-h*.3:.1f}" stroke="{m}" stroke-width="3" stroke-linecap="round" opacity=".75"></path>')
        for i in range(3): o.append(f'<path d="M{x+s*(i+.86):.1f} {y}q6 -20 14 0" fill="none" stroke="{"#D83B3B" if i%2 else "#B25AA6"}" stroke-width="5" stroke-linecap="round"></path>')
    elif kind == "surmai":
        for i in range(3):
            s = w/3; cx = x+s*(i+.5)
            o.append(f'<path d="M{cx-s*.44:.1f} {y}q-3 -26 14 -28 q{s*.3:.1f} -6 {s*.6:.1f} 0 q16 3 13 28z" fill="#8FA3B5"></path><path d="M{cx-s*.38:.1f} {y-2}q-1 -20 11 -21 q{s*.27:.1f} -5 {s*.54:.1f} 0 q12 2 10 21z" fill="#F3DDBF"></path><path d="M{cx-s*.2:.1f} {y-6}q{s*.2:.1f} -14 {s*.4:.1f} 0" fill="none" stroke="#E0A764" stroke-width="3"></path><circle cx="{cx:.1f}" cy="{y-13}" r="3.500" fill="#C98F55"></circle>')
    elif kind == "prawns":
        for i in range(6):
            s = w/6; cx = x+s*(i+.5)
            o.append(f'<path d="M{cx+s*.26:.1f} {y-4} a{s*.3:.1f} {s*.32:.1f} 0 1 0 {-s*.5:.1f} -4" fill="none" stroke="#F0865F" stroke-width="{s*.27:.1f}" stroke-linecap="round"></path><path d="M{cx+s*.26:.1f} {y-4} a{s*.3:.1f} {s*.32:.1f} 0 1 0 {-s*.5:.1f} -4" fill="none" stroke="#FFC2A6" stroke-width="{s*.1:.1f}" stroke-dasharray="3 5"></path>')
    elif kind == "broccoli":
        for i in range(6):
            s = w/6; cx = x+s*(i+.5)
            o.append(f'<path d="M{cx-4:.1f} {y}l2 -14h5l2 14z" fill="#A9C97A"></path>' + "".join(f'<circle cx="{cx+dx:.1f}" cy="{y-20+dy}" r="8" fill="{c}"></circle>' for dx,dy,c in ((-8,2,"#3C8B4A"),(8,2,"#3C8B4A"),(0,-5,"#4FA35C"))))
    elif kind == "bangda":
        o.append(f'<g transform="translate({x+8} {y-44}) scale({(w-16)/200:.3f} .5)">{fish_body("bangda")}</g>')
    elif kind == "chickpeas":
        for _ in range(46):
            cx, cy = r.uniform(x+8, x+w-8), y-6-r.random()*20
            o.append(f'<circle cx="{cx:.0f}" cy="{cy:.0f}" r="7" fill="#C98F3E"></circle><circle cx="{cx-1:.0f}" cy="{cy-2:.0f}" r="4.500" fill="#E8B968"></circle>')
    elif kind == "roast":
        m = x+w/2
        o.append(f'<path d="M{m-88} {y}C{m-104} {y-50} {m-40} {y-74} {m+18} {y-66}S{m+98} {y-30} {m+84} {y}z" fill="#C2682A"></path><path d="M{m-74} {y-8}C{m-84} {y-44} {m-34} {y-62} {m+12} {y-57}S{m+76} {y-30} {m+66} {y-10}z" fill="#E99A4C"></path><path d="M{m+20} {y-6}q44 -40 76 -12" fill="none" stroke="#B85A20" stroke-width="22" stroke-linecap="round"></path><circle cx="{m+104}" cy="{y-20}" r="8" fill="#F6EBD8"></circle><path d="M{m-54} {y-34}q26 -18 60 -14" fill="none" stroke="#FBC98B" stroke-width="6" stroke-linecap="round" opacity=".8"></path>')
    return "".join(o)

def pos(r, cx, cy, rad): a = r.uniform(0, 6.283); d = rad*math.sqrt(r.random()); return cx+d*math.cos(a), cy+d*math.sin(a)
def dish(base="rice", protein="tikka", veg="cucumber", size=150, plate="#FFFFFF", rim="#E4E9F2", garnish=True, lemon=True, seed=1):
    r = random.Random(f"{base}{protein}{veg}{seed}"); o = [f'<svg width="{size}" height="{size}" viewBox="0 0 200 200" aria-hidden="true" style="display: block; flex: none"><ellipse cx="102" cy="108" rx="92" ry="90" fill="#1A2444" opacity=".14"></ellipse><circle cx="100" cy="100" r="94" fill="{plate}"></circle><circle cx="100" cy="100" r="93" fill="none" stroke="{rim}" stroke-width="2"></circle><circle cx="100" cy="100" r="74" fill="{rim}" opacity=".55"></circle>']
    rc = {"turmeric":("#EDB33C","#FBDC7C"),"rice":("#E6DCC4","#FFFDF6"),"brown":("#A97A45","#D3AC7A"),"green":("#8DAA48","#C9DB86"),"khichdi":("#E0AC3A","#F6D677")}
    curry = {"gravy":("#C9521F","#E98144"),"fishcurry":("#D9692C","#F2A052"),"soup":("#D9A441","#F0CB78"),"dal":("#D99A2B","#F0C25A")}
    if base in rc:
        d, l = rc[base]; o.append(f'<path d="M36 92C34 52 74 32 104 38s52 26 44 60-40 52-72 48S38 124 36 92z" fill="{d}"></path>')
        for _ in range(150):
            x, y = pos(r, 90, 92, 50); a = r.uniform(0, 3.14); o.append(f'<path d="M{x:.0f} {y:.0f}l{math.cos(a)*8:.1f} {math.sin(a)*8:.1f}" stroke="{l}" stroke-width="3.300" stroke-linecap="round"></path>')
    elif base in curry:
        d, l = curry[base]; o.append(f'<circle cx="100" cy="100" r="72" fill="{d}"></circle><path d="M44 84c20 -30 60 -34 92 -14" fill="none" stroke="{l}" stroke-width="7" stroke-linecap="round" opacity=".7"></path>')
        for _ in range(14): x, y = pos(r, 100, 100, 62); o.append(f'<circle cx="{x:.0f}" cy="{y:.0f}" r="{r.uniform(2,6):.1f}" fill="{l}" opacity=".8"></circle>')
    elif base == "salad":
        for _ in range(46): x, y = pos(r, 100, 100, 60); a = r.uniform(0,360); o.append(f'<path transform="translate({x:.0f} {y:.0f}) rotate({a:.0f})" d="M-13 0q13 -13 26 0q-13 13 -26 0z" fill="{r.choice(["#5FA84C","#7DBE5F","#3F8B44","#94CC70"])}"></path>')
    elif base == "toast":
        for k,(x,y,a) in enumerate(((66,86,-12),(118,76,9))): o.append(f'<g transform="translate({x} {y}) rotate({a})"><rect x="-32" y="-30" width="64" height="62" rx="13" fill="#B9793C"></rect><rect x="-27" y="-25" width="54" height="52" rx="9" fill="#EBC58D"></rect></g>')
    # vegetables, low right
    vs = [(140,136),(120,154),(152,112),(98,162),(128,128)]
    for i,(x,y) in enumerate(vs):
        if veg == "cucumber": o.append(f'<circle cx="{x}" cy="{y}" r="17" fill="#4E9A51"></circle><circle cx="{x}" cy="{y}" r="14.500" fill="#DDF2C8"></circle><g fill="#B9DDA0">' + "".join(f'<circle cx="{x+6*math.cos(k*1.05):.1f}" cy="{y+6*math.sin(k*1.05):.1f}" r="1.800"></circle>' for k in range(6)) + '</g>')
        elif veg in ("broccoli","greens"): o.append("".join(f'<circle cx="{x+dx}" cy="{y+dy}" r="10" fill="{c}"></circle>' for dx,dy,c in ((-8,4,"#2F7D40"),(8,4,"#3C8B4A"),(0,-6,"#4FA35C"),(0,3,"#66B870"))))
        elif veg == "beans": o.append(f'<path d="M{x-20} {y+r.uniform(-8,8):.0f}q18 {r.uniform(-12,12):.0f} 38 {r.uniform(-6,6):.0f}" stroke="{["#4C9A46","#6BB45A"][i%2]}" stroke-width="8" stroke-linecap="round" fill="none"></path>')
        elif veg == "peppers": o.append(f'<path d="M{x-16} {y}q16 -18 32 2" stroke="{["#E14B3B","#F2B33C","#4FA35C"][i%3]}" stroke-width="9" stroke-linecap="round" fill="none"></path>')
        elif veg == "tomato": o.append(f'<circle cx="{x}" cy="{y}" r="14" fill="#D9412F"></circle><circle cx="{x}" cy="{y}" r="10" fill="#F07A5E"></circle><path d="M{x-7} {y}h14M{x} {y-7}v14" stroke="#FBD0BE" stroke-width="2.500"></path>')
    ps = [(84,78),(118,92),(78,114),(112,122),(58,92),(100,56)]
    def blob(x, y, c1, c2, mark, s=1):
        a = r.uniform(0,360); return f'<g transform="translate({x} {y}) rotate({a:.0f}) scale({s})"><path d="M-21 -8C-20 -20 -4 -20 6 -18S24 -8 21 6 6 20 -8 17 -22 4 -21 -8z" fill="{c2}"></path><path d="M-17 -8C-16 -17 -3 -17 5 -15S19 -7 17 4 5 15 -7 13 -18 2 -17 -8z" fill="{c1}"></path><path d="M-9 -9l5 17M3 -11l5 17" stroke="{mark}" stroke-width="3.500" stroke-linecap="round" opacity=".7"></path></g>'
    if protein in ("tikka","greentikka","lemonchicken"):
        c = {"tikka":("#EC7B3F","#C24A1E","#6B220E"),"greentikka":("#9DBB52","#6B8E30","#36500F"),"lemonchicken":("#EBB25C","#C98636","#7E4A14")}[protein]
        o += [blob(x,y,*c) for x,y in ps[:5]]
    elif protein in ("curryChicken","kheema"):
        o += [blob(x+4,y+4,"#D98A4A","#A85A26","#7A3510",.95 if protein[0]=="c" else .38) for x,y in (ps[:5] if protein[0]=="c" else [pos(r,92,94,46) for _ in range(38)])]
        if protein == "kheema": o += [f'<circle cx="{x:.0f}" cy="{y:.0f}" r="4.500" fill="#6BB45A"></circle>' for x,y in (pos(r,92,94,46) for _ in range(14))]
    elif protein == "steak":
        for x,y,a in ((86,72,-18),(104,112,14)): o.append(f'<g transform="translate({x} {y}) rotate({a})"><path d="M-40 0C-38 -22 -14 -24 0 -20S40 -18 40 2 14 22 -2 20 -40 20 -40 0z" fill="#8A9BAC"></path><path d="M-35 0C-33 -17 -13 -19 0 -15S35 -13 35 2 13 17 -2 15 -35 16 -35 0z" fill="#F0C48A"></path><path d="M-22 -6q22 -8 44 2M-20 5q20 6 40 0" stroke="#C98436" stroke-width="3" fill="none" stroke-linecap="round"></path><circle r="4.500" fill="#B9763A"></circle></g>')
    elif protein == "wholefish": o.append(f'<g transform="translate(12 118) rotate(-24) scale(.86 .9)">{fish_body("bangda", crumb=True)}</g>')
    elif protein == "prawns":
        for i,(x,y) in enumerate(ps): a = i*61; o.append(f'<g transform="translate({x} {y}) rotate({a})"><path d="M10 10a15 15 0 1 0 -20 -2" fill="none" stroke="#E8734E" stroke-width="12" stroke-linecap="round"></path><path d="M10 10a15 15 0 1 0 -20 -2" fill="none" stroke="#FFC7AC" stroke-width="4" stroke-dasharray="3 6"></path><path d="M10 10l8 6M10 10l9 -1" stroke="#C94F2C" stroke-width="3.500" stroke-linecap="round"></path></g>')
    elif protein == "drumsticks":
        for x,y,a in ((78,74,35),(112,96,20),(84,122,50)): o.append(f'<g transform="translate({x} {y}) rotate({a})"><rect x="18" y="-4.500" width="32" height="9" rx="4.500" fill="#F6EBD8"></rect><circle cx="51" cy="-5" r="6" fill="#F6EBD8"></circle><circle cx="51" cy="5" r="6" fill="#F6EBD8"></circle><path d="M26 0C20 16 -4 24 -22 16S-32 -18 -14 -22 22 -14 26 0z" fill="#C2511F"></path><path d="M16 -2C10 9 -6 15 -18 10S-25 -12 -12 -15 12 -10 16 -2z" fill="#EA8242"></path></g>')
    elif protein == "chickpeas": o += [f'<circle cx="{x:.0f}" cy="{y:.0f}" r="8.500" fill="#C98F3E"></circle><circle cx="{x-1.5:.0f}" cy="{y-2:.0f}" r="6" fill="#E8B968"></circle>' for x,y in (pos(r,94,92,50) for _ in range(24))]
    elif protein == "egg": o += [f'<path transform="translate({x} {y}) rotate({r.uniform(0,300):.0f})" d="M-20 0c0-14 14-18 24-13s18 14 8 22-32 8-32-9z" fill="{c}"></path>' for x,y,c in [(p[0],p[1],["#F7CF55","#FBE08C"][k%2]) for k,p in enumerate(ps+[(94,94),(70,70),(120,72)])]] + [f'<circle cx="{x:.0f}" cy="{y:.0f}" r="5" fill="#3F8B44"></circle>' for x,y in (pos(r,92,92,40) for _ in range(12))]
    if garnish: o += [f'<path transform="translate({x:.0f} {y:.0f}) rotate({r.uniform(0,360):.0f})" d="M0 0c-3-7 3-9 4-5 3-3 7 1 3 4 4 2 1 6-3 4-1 4-6 2-4-3z" fill="#3E9A4B"></path>' for x,y in (pos(r,92,92,46) for _ in range(9))]
    if lemon: o.append('<g transform="translate(48 146) rotate(-30)"><path d="M-19 0a19 19 0 0 1 38 0z" fill="#F2C230"></path><path d="M-15 -1a15 15 0 0 1 30 0z" fill="#FFF0A8"></path><path d="M0 -1V-14M0 -1l-10 -9M0 -1l10 -9" stroke="#F2C230" stroke-width="2"></path></g>')
    return "".join(o) + "</svg>"

# ---------- fish, from the side, in a 200 x 90 box ----------
FISH = {"surmai":(186,15,"#5F7F9E","#C9DAE6","bars"),"bangda":(168,20,"#2F7C86","#D5E6E0","waves"),"pomfret":(128,38,"#8E99A6","#E9EDF1","plain"),"halwa":(130,37,"#3F4650","#7F8893","plain"),"rohu":(168,26,"#A8714B","#EBCDA6","scales"),"catla":(158,31,"#7D858F","#DCE1E6","scales"),"tarli":(140,14,"#3E6FA8","#DCE8F4","dots"),"rawas":(174,21,"#8FA0AE","#EDF1F4","plain"),"basa":(164,20,"#77808C","#F0E9E4","plain"),"bhetki":(162,27,"#8B8A6E","#E9E6D2","scales")}
def fish_body(k, crumb=False):
    ln, h, a, b, pat = FISH[k]; x0 = (200-ln)/2; x1 = x0+ln*.84; y = 45; r = random.Random(k)
    if crumb: a, b = "#C9853A", "#F0BE73"
    o = [f'<path d="M{x1-6:.0f} {y}L{x0+ln:.0f} {y-h*.85-6:.0f}q-9 {h*.85+6:.0f} 0 {h*1.7+12:.0f}z" fill="{a}"></path><path d="M{x0+ln*.38:.0f} {y-h+3}q{ln*.12:.0f} {-h*.55-5:.0f} {ln*.28:.0f} {h*.18:.0f}z" fill="{a}"></path><path d="M{x0+ln*.45:.0f} {y+h-4}q{ln*.1:.0f} {h*.5+5:.0f} {ln*.2:.0f} {-h*.05:.0f}z" fill="{a}"></path>',
         f'<path d="M{x0:.0f} {y+2}C{x0+ln*.16:.0f} {y-h*1.25:.0f} {x0+ln*.55:.0f} {y-h*1.25:.0f} {x1:.0f} {y-4}L{x1:.0f} {y+4}C{x0+ln*.55:.0f} {y+h*1.25:.0f} {x0+ln*.16:.0f} {y+h*1.2:.0f} {x0:.0f} {y+2}z" fill="{b}"></path>',
         f'<path d="M{x0:.0f} {y+2}C{x0+ln*.16:.0f} {y-h*1.25:.0f} {x0+ln*.55:.0f} {y-h*1.25:.0f} {x1:.0f} {y-4}C{x0+ln*.6:.0f} {y-h*.1:.0f} {x0+ln*.25:.0f} {y-h*.2:.0f} {x0:.0f} {y+2}z" fill="{a}"></path>']
    xs = [x0+ln*(.3+.075*i) for i in range(7)]
    if crumb: o += [f'<circle cx="{r.uniform(x0+24,x1-14):.0f}" cy="{y+r.uniform(-h*.6,h*.6):.0f}" r="{r.uniform(1.5,3):.1f}" fill="{r.choice(["#FFE2AE","#A8652A"])}"></circle>' for _ in range(50)] + [f'<path d="M{x0+ln*f:.0f} {y-h*.55:.0f}l8 {h*1.05:.0f}" stroke="#8C4A17" stroke-width="3.500" stroke-linecap="round"></path>' for f in (.36,.5,.63)]
    elif pat == "bars": o += [f'<path d="M{x:.0f} {y-h*.55:.0f}q3 {h*.5:.0f} 0 {h*.9:.0f}" stroke="{a}" stroke-width="3" opacity=".55" fill="none"></path>' for x in xs]
    elif pat == "waves": o += [f'<path d="M{x:.0f} {y-h*.8:.0f}q6 {h*.25:.0f} 0 {h*.42:.0f}t0 {h*.3:.0f}" stroke="#12444C" stroke-width="3" fill="none"></path>' for x in xs]
    elif pat == "dots": o += [f'<circle cx="{x:.0f}" cy="{y+1}" r="2" fill="#274C78"></circle>' for x in xs]
    elif pat == "scales": o += [f'<path d="M{x0+ln*.28+i*11+(j%2)*5:.0f} {y-h*.55+j*h*.32:.0f}q5 4 0 8" stroke="{a}" stroke-width="1.600" fill="none" opacity=".75"></path>' for i in range(int(ln*.48/11)) for j in range(4)]
    o.append(f'<path d="M{x0+ln*.215:.0f} {y-h*.62:.0f}q8 {h*.62:.0f} 0 {h*1.25:.0f}" stroke="{"#8C4A17" if crumb else "#2B3542"}" stroke-width="2" fill="none" opacity=".45"></path><circle cx="{x0+ln*.1:.0f}" cy="{y-3}" r="4.600" fill="#fff"></circle><circle cx="{x0+ln*.1:.0f}" cy="{y-3}" r="2.700" fill="#14213F"></circle>')
    return "".join(o)
def tray(food, lid="#C4493C"): return f'<path d="M8 22h48v28a6 6 0 0 1-6 6H14a6 6 0 0 1-6-6z" fill="#DDE6F2"></path>{food}<rect x="6" y="14" width="52" height="10" rx="5" fill="{lid}"></rect>'
def jar(body, dots, lid="#8C6B3A", r=3): return f'<path d="M12 22h40v32a4 4 0 0 1-4 4H16a4 4 0 0 1-4-4z" fill="{body}"></path><rect x="10" y="12" width="44" height="11" rx="5" fill="{lid}"></rect><g fill="{dots}">' + "".join(f'<circle cx="{x}" cy="{y}" r="{r}"></circle>' for x, y in ((22,34),(32,40),(42,33),(26,49),(40,48),(33,30))) + "</g>"
def bag(body, band, label): return f'<path d="M14 16q18-8 36 0l4 36q-22 10-44 0z" fill="{body}"></path><path d="M16 12h32v7H16z" fill="{band}"></path><path d="M22 30h20v14H22z" fill="{label}"></path>'
def small_fish(k): return '<g transform="translate(-2 17) scale(.34)">' + fish_body(k) + "</g>"
def carton(c, mark): return f'<path d="M16 24l6-12h20l6 12v32a3 3 0 0 1-3 3H19a3 3 0 0 1-3-3z" fill="#fff" stroke="#C9D6EA" stroke-width="2"></path><path d="M16 24h32v14H16z" fill="{c}"></path><rect x="22" y="7" width="20" height="6" rx="2" fill="{c}"></rect>{mark}'
LEG = '<g transform="translate({x} {y}) rotate({a}) scale(.62)"><rect x="18" y="-4.500" width="32" height="9" rx="4.500" fill="#F6EBD8"></rect><circle cx="51" cy="-5" r="6" fill="#F6EBD8"></circle><circle cx="51" cy="5" r="6" fill="#F6EBD8"></circle><path d="M26 0C20 16 -4 24 -22 16S-32 -18 -14 -22 22 -14 26 0z" fill="#E89A80"></path><path d="M16 -2C10 9 -6 15 -18 10S-25 -12 -12 -15 12 -10 16 -2z" fill="#F6BFA9"></path></g>'
MORE = {
 "whole-chicken": '<ellipse cx="32" cy="54" rx="25" ry="5" fill="#B9C6DA"></ellipse><path d="M8 40C4 24 20 13 35 15s23 14 21 26-12 13-24 13S11 52 8 40z" fill="#E9A98F"></path><path d="M13 37c-2-11 9-18 21-17s17 9 16 18-9 10-18 10-17-2-19-11z" fill="#F6C6B1"></path><path d="M38 46q10-14 20-9" stroke="#DE9479" stroke-width="9" fill="none" stroke-linecap="round"></path><path d="M21 28q8-6 17-4" stroke="#FDE6DB" stroke-width="3" fill="none" stroke-linecap="round"></path>',
 "breast": tray('<path d="M13 41c0-9 12-14 22-12s17 5 15 12-12 11-21 10-16-3-16-10z" fill="#F6C6B1"></path><path d="M19 38c3-5 11-6 17-5" stroke="#FDE6DB" stroke-width="3" fill="none" stroke-linecap="round"></path>'),
 "drumsticks": LEG.format(x=24, y=26, a=35) + LEG.format(x=26, y=44, a=20),
 "curry-cut": tray('<path d="M14 40c0-7 7-10 13-8s8 6 5 11-18 6-18-3z" fill="#F3B79E"></path><path d="M34 36c3-6 13-6 16 0s-2 13-9 12-10-6-7-12z" fill="#EBA58A"></path><circle cx="42" cy="41" r="3" fill="#FFF3E8"></circle><circle cx="22" cy="40" r="2.500" fill="#FFF3E8"></circle>'),
 "mince": tray('<g fill="none" stroke-width="5" stroke-linecap="round"><path d="M15 34q6-6 12 0t12 0 10 0" stroke="#F3B79E"></path><path d="M15 42q6-6 12 0t12 0 10 0" stroke="#E79C80"></path><path d="M15 50q6-6 12 0t12 0 10 0" stroke="#F3B79E"></path></g>'),
 "rohu": small_fish("rohu"),
 "salmon": '<path d="M7 40C9 24 30 16 47 20q9 2 10 12c1 10-6 16-17 17S5 54 7 40z" fill="#F0805C"></path><path d="M18 26q6 11 2 24M29 21q7 13 3 29M41 20q7 13 2 28" stroke="#FFC3AC" stroke-width="3" fill="none"></path><path d="M7 40c1 9 9 11 20 11s26-3 29-13" stroke="#8FA0AE" stroke-width="4" fill="none" stroke-linecap="round"></path>',
 "prawns": '<path d="M48 44a18 18 0 1 0 -31 -5" fill="none" stroke="#F0865F" stroke-width="13" stroke-linecap="round"></path><path d="M48 44a18 18 0 1 0 -31 -5" fill="none" stroke="#FFC7AC" stroke-width="4" stroke-dasharray="3 6"></path><path d="M17 40l-7 9M17 40l1 12" stroke="#C94F2C" stroke-width="4" stroke-linecap="round"></path>',
 "cauliflower": '<path d="M10 34q-4 20 22 22 26-2 22-22-8 8-22 8t-22-8z" fill="#6BB45A"></path><g fill="#F3EDDC"><circle cx="19" cy="31" r="10"></circle><circle cx="45" cy="31" r="10"></circle><circle cx="32" cy="22" r="12"></circle><circle cx="32" cy="35" r="11"></circle></g><g fill="#FFFDF6"><circle cx="28" cy="18" r="5"></circle><circle cx="17" cy="28" r="4"></circle><circle cx="44" cy="27" r="4"></circle></g>',
 "carrot": '<path d="M44 20c7 7 3 13-3 18L14 57c-5 3-9-1-6-6l19-27c5-6 11-10 17-4z" fill="#F0852E"></path><path d="M24 34l6 5M18 43l5 4M33 26l6 6" stroke="#C8621A" stroke-width="2.500" stroke-linecap="round"></path><path d="M44 20q-2-10 4-14M45 20q6-8 13-7M45 20q8-2 12 4" stroke="#4C9A46" stroke-width="4" fill="none" stroke-linecap="round"></path>',
 "peas": '<path d="M6 40C16 16 44 12 58 18 56 38 34 56 12 50q-6-3-6-10z" fill="#4C9A46"></path><g fill="#8ED08C"><circle cx="18" cy="41" r="6"></circle><circle cx="30" cy="35" r="7"></circle><circle cx="43" cy="28" r="6"></circle></g>',
 "spinach": '<path d="M32 58V34M32 44L18 32M32 42l14-12" stroke="#5FA84C" stroke-width="3.500" stroke-linecap="round"></path><path d="M32 38C20 30 22 12 32 5c10 7 12 25 0 33z" fill="#3F8B44"></path><path d="M20 38C8 38 4 26 7 18c10 0 16 9 13 20z" fill="#5FA84C"></path><path d="M44 36c12 0 16-12 13-20-10 0-16 9-13 20z" fill="#5FA84C"></path>',
 "salad": '<path d="M8 32C6 16 22 8 32 12c10-6 26 4 24 20S42 56 32 56 10 48 8 32z" fill="#5FA84C"></path><path d="M16 34c0-10 8-15 16-12 8-3 16 2 16 12S40 50 32 50s-16-6-16-16z" fill="#94CC70"></path><path d="M32 50V26M32 40l-8-7M32 38l8-7" stroke="#E4F4D4" stroke-width="2.500" fill="none" stroke-linecap="round"></path>',
 "sprouts": '<g fill="none" stroke="#F2EBD6" stroke-width="5" stroke-linecap="round"><path d="M18 26q-6 14 6 28"></path><path d="M32 20q-8 16 4 34"></path><path d="M46 26q-2 14-2 28"></path></g><g fill="#6BB45A"><ellipse cx="18" cy="22" rx="8" ry="6"></ellipse><ellipse cx="32" cy="15" rx="8" ry="6"></ellipse><ellipse cx="46" cy="22" rx="8" ry="6"></ellipse></g>',
 "potato": '<path d="M9 38C7 24 20 13 34 14s24 11 21 24-16 18-26 17S11 50 9 38z" fill="#C99F6D"></path><path d="M18 30c4-7 11-9 18-8" stroke="#E6C899" stroke-width="4" fill="none" stroke-linecap="round"></path><g fill="#94703F"><circle cx="26" cy="38" r="2"></circle><circle cx="42" cy="32" r="2"></circle><circle cx="38" cy="45" r="2"></circle></g>',
 "bread": '<path d="M10 24c0-9 9-12 22-12s22 3 22 12c0 4-2 6-4 7v20a4 4 0 0 1-4 4H18a4 4 0 0 1-4-4V31c-2-1-4-3-4-7z" fill="#B9793C"></path><path d="M16 24c0-5 6-7 16-7s16 2 16 7c0 3-2 4-4 5v19H20V29c-2-1-4-2-4-5z" fill="#EBC58D"></path><g fill="#B9793C"><circle cx="27" cy="30" r="1.800"></circle><circle cx="37" cy="26" r="1.800"></circle><circle cx="34" cy="38" r="1.800"></circle></g>',
 "butter": '<path d="M6 36l12-14h40L50 36z" fill="#FBE59A"></path><path d="M6 36h44v14H6z" fill="#F2CB55"></path><path d="M50 36l8-14v13l-8 15z" fill="#D9AE3C"></path><path d="M20 36v14" stroke="#FFF6D2" stroke-width="2.500"></path>',
 "milk": carton("#4F8DF0", '<path d="M32 42c5 6 5 11 0 11s-5-5 0-11z" fill="#9CC2F7"></path>'),
 "coconut-milk": carton("#3F8B44", '<circle cx="32" cy="47" r="7" fill="#7A5230"></circle><circle cx="32" cy="47" r="4.500" fill="#FFFDF6"></circle>'),
 "thigh": None, "ghee": jar("#F4CF62", "#FBE59A", "#C98436", 4), "rajma": jar("#A8323A", "#D8646A"), "chickpeas": jar("#D9A45A", "#F2CE93", r=4), "peanuts": jar("#C98B4E", "#EBC08A", r=4), "cashews": jar("#EBD9B0", "#FFF6E0", r=4),
 "besan": bag("#F2D67B", "#C9A233", "#FFF6D2"), "rava": bag("#F0E3C4", "#4F8DF0", "#FFFFFF"), "poha": bag("#F4EBD6", "#3F8B44", "#FFFFFF"), "oats": bag("#DDBB8B", "#8C5A2B", "#FFF3E0")}

def item(k, s=52):
    g = MORE.get(k) or {
     "chicken":'<path d="M8 22h48v28a6 6 0 0 1-6 6H14a6 6 0 0 1-6-6z" fill="#DDE6F2"></path><path d="M15 38c0-10 10-13 18-11s17 3 16 12-10 11-18 10-16-2-16-11z" fill="#F3B79E"></path><path d="M20 36c1-6 8-7 13-6" stroke="#FAD9CB" stroke-width="3" fill="none" stroke-linecap="round"></path><rect x="6" y="14" width="52" height="10" rx="5" fill="#C4493C"></rect>',
     "surmai":'<g transform="translate(-2 17) scale(.34)">'+fish_body("surmai")+'</g>', "bangda":'<g transform="translate(-2 17) scale(.34)">'+fish_body("bangda")+'</g>',
     "rice":'<path d="M14 16q18-8 36 0l4 36q-22 10-44 0z" fill="#E9D6AE"></path><path d="M16 12h32v7H16z" fill="#B98A45"></path><path d="M22 30h20v14H22z" fill="#FFF9EA"></path><path d="M26 40l4-6M32 41l3-7M38 40l1-6" stroke="#C9A25C" stroke-width="2.500" stroke-linecap="round"></path>',
     "curd":'<path d="M12 20h40l-4 34a4 4 0 0 1-4 3H20a4 4 0 0 1-4-3z" fill="#fff" stroke="#C9D6EA" stroke-width="2"></path><rect x="9" y="13" width="46" height="9" rx="4.500" fill="#4F8DF0"></rect><path d="M21 38q11 9 22 0" stroke="#4F8DF0" stroke-width="4" fill="none" stroke-linecap="round"></path>',
     "lemon":'<path d="M8 34C10 18 28 12 42 18q6 2 12 0-1 6 1 11C58 46 40 56 24 50q-8-3-13 0 1-8-3-16z" fill="#F6CB38"></path><path d="M18 30c3-7 11-10 18-9" stroke="#FCE58B" stroke-width="4" fill="none" stroke-linecap="round"></path>',
     "coriander":'<path d="M32 58V30M32 42l-13-13M32 40l13-13" stroke="#4C9A46" stroke-width="3.500" stroke-linecap="round"></path><g fill="#4FA35C"><circle cx="32" cy="18" r="10"></circle><circle cx="16" cy="25" r="9"></circle><circle cx="48" cy="24" r="9"></circle></g><g fill="#7CC36C"><circle cx="29" cy="14" r="5"></circle><circle cx="13" cy="22" r="4"></circle><circle cx="46" cy="20" r="4"></circle></g>',
     "onion":'<path d="M32 12c2 8 20 10 20 25S42 56 32 56 12 52 12 37 30 20 32 12z" fill="#B5487F"></path><path d="M32 22c-8 7-11 22-5 32M32 22c8 7 11 22 5 32" stroke="#DB8DB3" stroke-width="2.500" fill="none"></path><path d="M32 14l-3-8M32 14l4-7" stroke="#8C6B3A" stroke-width="3" stroke-linecap="round"></path>',
     "tomato":'<path d="M32 18c14-6 24 4 23 17S44 57 32 57 10 48 9 35 18 12 32 18z" fill="#E04A34"></path><path d="M32 20l-9-6M32 20l9-6M32 20V9M32 20l-6 6M32 20l6 6" stroke="#3F8B44" stroke-width="4" stroke-linecap="round"></path>',
     "broccoli":'<path d="M26 56l3-20h7l3 20z" fill="#A9C97A"></path><g fill="#3C8B4A"><circle cx="18" cy="30" r="11"></circle><circle cx="46" cy="30" r="11"></circle><circle cx="32" cy="20" r="13"></circle></g><g fill="#5FB06A"><circle cx="28" cy="16" r="5"></circle><circle cx="15" cy="27" r="4"></circle><circle cx="43" cy="26" r="4"></circle></g>',
     "cucumber":'<g transform="rotate(-35 32 32)"><rect x="6" y="22" width="52" height="20" rx="10" fill="#3F8B44"></rect><path d="M14 28h34M14 35h34" stroke="#7CC36C" stroke-width="2.500" stroke-linecap="round" stroke-dasharray="7 5"></path></g>',
     "eggs":'<path d="M6 36h52l-4 16a4 4 0 0 1-4 3H14a4 4 0 0 1-4-3z" fill="#A9B4C4"></path><g fill="#F7E3CB"><ellipse cx="18" cy="31" rx="8.500" ry="11"></ellipse><ellipse cx="46" cy="31" rx="8.500" ry="11"></ellipse></g><ellipse cx="32" cy="30" rx="8.500" ry="11" fill="#FFF3E3"></ellipse><path d="M6 36h52l-1 6H7z" fill="#C4CDDA"></path>',
     "capsicum":'<path d="M32 20c-6-5-20-3-20 12s8 25 13 25q4 0 7-3 3 3 7 3c5 0 13-10 13-25S38 15 32 20z" fill="#4FA35C"></path><path d="M20 28c-2 6 0 14 3 19" stroke="#8ED08C" stroke-width="3.500" fill="none" stroke-linecap="round"></path><path d="M32 21q-1-9 5-11" stroke="#2F6B36" stroke-width="5" fill="none" stroke-linecap="round"></path>',
     "beans":'<g fill="none" stroke-width="6" stroke-linecap="round"><path d="M10 46q18-26 44-30" stroke="#4C9A46"></path><path d="M12 54q22-22 44-24" stroke="#6BB45A"></path><path d="M20 58q18-14 36-14" stroke="#3F8B44"></path></g>',
     "oil":'<path d="M24 20h16l5 12v22a4 4 0 0 1-4 4H23a4 4 0 0 1-4-4V32z" fill="#F0B93A"></path><rect x="26" y="7" width="12" height="13" rx="3" fill="#3F8B44"></rect><rect x="24" y="36" width="16" height="13" rx="3" fill="#FFF3CC"></rect>',
     "spice":'<rect x="16" y="18" width="32" height="40" rx="7" fill="#D9602B"></rect><rect x="14" y="8" width="36" height="12" rx="5" fill="#2A313C"></rect><rect x="21" y="30" width="22" height="16" rx="4" fill="#FFE9D2"></rect>',
     "dal":'<path d="M12 22h40v32a4 4 0 0 1-4 4H16a4 4 0 0 1-4-4z" fill="#F2C84B"></path><rect x="10" y="12" width="44" height="11" rx="5" fill="#8C6B3A"></rect><g fill="#FBE08C"><circle cx="22" cy="34" r="3"></circle><circle cx="32" cy="40" r="3"></circle><circle cx="42" cy="33" r="3"></circle><circle cx="26" cy="49" r="3"></circle><circle cx="40" cy="48" r="3"></circle></g>'}[k]
    return f'<svg width="{s}" height="{s}" viewBox="0 0 64 64" aria-hidden="true" style="display: block; flex: none">{g}</svg>'


# ---------- what is on Level 1 and Level 2 of the cooker, in the cooker's own 520 x 400 box ----------
RICE = {"turmeric rice":("#F7D266","#E5A92E"), "khichdi":("#F7D266","#E5A92E"), "green rice":("#C9DB86","#8DAA48"), "rice":("#FBF6E9","#DDD0B2")}
def level1(l1, wet):
    o = []; r = random.Random(7); top, bot = 284, 328
    if l1 in RICE:
        c, c2 = RICE[l1]
        if wet: o.append(f'<path d="M62 {top-4}q14 -6 28 0t28 0 28 0 28 0 28 0 28 0 28 0 28 0 28 0h8l-5 44q-1 6-7 6H74q-6 0-7-6z" fill="#8FCBEE" opacity=".55"></path>')
        yy = top+16 if wet else top-2
        o.append(f'<path d="M65 {yy}q64 -7 128 0t128 0l-4 {bot-yy-4}q-1 6-7 6H76q-6 0-7-6z" fill="{c2}"></path>')
        for _ in range(120):
            x, y, a = r.uniform(74, 312), r.uniform(yy+3, bot-3), r.uniform(0, 3.14)
            o.append(f'<path d="M{x:.0f} {y:.0f}l{math.cos(a)*7:.1f} {math.sin(a)*3:.1f}" stroke="{c}" stroke-width="3" stroke-linecap="round"></path>')
    elif l1 == "water": o.append('<path d="M64 304q14 -5 28 0t28 0 28 0 28 0 28 0 28 0 28 0 28 0 28 0h2l-3 20q-1 6-7 6H75q-6 0-7-6z" fill="#7CC4EE" opacity=".85"></path>')
    elif l1 == "gravy": o.append('<path d="M63 292q32 -6 65 0t65 0 65 0 64 0l-4 32q-1 6-7 6H74q-6 0-7-6z" fill="#D9602B"></path><g fill="#F0975A"><circle cx="110" cy="300" r="5"></circle><circle cx="180" cy="306" r="4"></circle><circle cx="260" cy="299" r="6"></circle></g>')
    elif l1.startswith("crisper"):
        if l1.endswith("roast"): o.append('<path d="M66 312q14 -5 28 0t28 0 28 0 28 0 28 0 28 0 28 0 28 0 24 0l-3 12q-1 6-7 6H75q-6 0-7-6z" fill="#7CC4EE" opacity=".85"></path>')
        o.append('<rect x="64" y="302" width="258" height="6" rx="3" fill="#C7D0DB"></rect><path d="M84 308v16M302 308v16" stroke="#C7D0DB" stroke-width="5"></path>' + side_food(l1.split()[1], 84, 302, 218))
    return "".join(o)

# ---------- a frying pan from above, 500 x 340, with that recipe's food in it ----------
def pan(base, protein):
    food = re.sub(r"^<ellipse.*?</ellipse>(<circle[^>]*></circle>){3}", "", re.sub(r"^<svg[^>]*>|</svg>$", "", dish(base if base in ("gravy", "fishcurry", "soup", "khichdi") else "", protein, "", lemon=False, garnish=False)))
    return ('<ellipse cx="212" cy="312" rx="180" ry="16" fill="#000000" opacity=".28"></ellipse><rect x="340" y="140" width="156" height="30" rx="15" fill="#39424F"></rect><rect x="350" y="146" width="130" height="7" rx="3.500" fill="#6E7B8C"></rect>'
            '<circle cx="208" cy="155" r="152" fill="#4A5563"></circle><circle cx="208" cy="155" r="138" fill="#262D38"></circle><circle cx="208" cy="155" r="122" fill="#323B48"></circle><ellipse cx="208" cy="160" rx="108" ry="98" fill="#E3A63B" opacity=".34"></ellipse>'
            f'<g transform="translate(63 10) scale(1.45)">{food}</g>')

# ---------- flattening ----------
def mul(a, b): return (a[0]*b[0]+a[2]*b[1], a[1]*b[0]+a[3]*b[1], a[0]*b[2]+a[2]*b[3], a[1]*b[2]+a[3]*b[3], a[0]*b[4]+a[2]*b[5]+a[4], a[1]*b[4]+a[3]*b[5]+a[5])
def matrix(s):
    m = (1, 0, 0, 1, 0, 0)
    for name, args in re.findall(r"(\w+)\(([^)]*)\)", s or ""):
        v = [float(x) for x in re.split(r"[ ,]+", args.strip())]
        if name == "translate": m = mul(m, (1, 0, 0, 1, v[0], v[1] if len(v) > 1 else 0))
        elif name == "scale": m = mul(m, (v[0], 0, 0, v[-1], 0, 0))
        elif name == "rotate":
            c, z = math.cos(math.radians(v[0])), math.sin(math.radians(v[0])); x, y = (v[1], v[2]) if len(v) == 3 else (0, 0)
            m = mul(m, (c, z, -z, c, x-c*x+z*y, y-z*x-c*y))
        else: raise ValueError(name)
    return m
n = lambda x: f"{float(x):.2f}".rstrip("0").rstrip(".") or "0"
def shape(e):
    g = lambda k: float(e.get(k, 0))
    if e.tag == "path": return re.sub(r"(\d*\.\d+)", lambda x: n(x.group()), e.get("d"))
    if e.tag == "rect":
        x, y, w, h = g("x"), g("y"), g("width"), g("height"); q = min(g("rx"), w/2, h/2)
        return f"M{n(x+q)} {n(y)}H{n(x+w-q)}A{n(q)} {n(q)} 0 0 1 {n(x+w)} {n(y+q)}V{n(y+h-q)}A{n(q)} {n(q)} 0 0 1 {n(x+w-q)} {n(y+h)}H{n(x+q)}A{n(q)} {n(q)} 0 0 1 {n(x)} {n(y+h-q)}V{n(y+q)}A{n(q)} {n(q)} 0 0 1 {n(x+q)} {n(y)}z"
    rx, ry = (g("r"), g("r")) if e.tag == "circle" else (g("rx"), g("ry"))
    return f"M{n(g('cx')-rx)} {n(g('cy'))}a{n(rx)} {n(ry)} 0 1 0 {n(2*rx)} 0a{n(rx)} {n(ry)} 0 1 0 {n(-2*rx)} 0z"
def flat(svg):
    out = []
    def walk(e, m, look):
        m = mul(m, matrix(e.get("transform"))); look = {**look, **{k: e.get(k) for k in ("fill", "stroke", "stroke-width", "stroke-dasharray") if e.get(k)}}
        look["o"] = look.get("o", 1) * float(e.get("opacity", 1))
        if e.tag in ("path", "rect", "circle", "ellipse"):
            hexa = lambda c: "" if c in (None, "none") else (c[1:] if len(c) == 7 else "".join(x*2 for x in c[1:])).upper()
            f, s = hexa(look.get("fill", "#000000")), hexa(look.get("stroke"))
            if e.tag == "path" and s and not look.get("fill"): f = ""      # an open line; SVG would fill it black
            tr = "" if m == (1, 0, 0, 1, 0, 0) else " ".join(f"{x:.3f}".rstrip("0").rstrip(".") for x in m)
            head = "|".join((f, s, n(look.get("stroke-width", 1)) if s else "", "" if look["o"] == 1 else n(look["o"]), look.get("stroke-dasharray", "") if s else "", tr))
            if out and out[-1][0] == head and look["o"] == 1: out[-1][1] += shape(e)     # grains of rice are one shape
            else: out.append([head, shape(e)])
        for k in e: walk(k, m, look)
    walk(ET.fromstring(f"<g>{svg}</g>"), (1, 0, 0, 1, 0, 0), {})
    return [h + "|" + d for h, d in out]
inner = lambda svg: re.sub(r"^<svg[^>]*>|</svg>$", "", svg)

if __name__ == "__main__":
    book = json.load(open(sys.argv[1].replace("kitchen-art", "kitchen")))
    MORE["thigh"] = inner(item("chicken")); MORE["moong-dal"] = inner(item("dal"))
    items = {i["item"] for r in book["recipes"] for i in r["ingredients"]} | {s["item"] for s in book["settings"]} | {"spice", "lemon", "coriander"}
    cook = [r["cooker"] for r in book["recipes"] if r["cooker"]]
    pictures = {f"item/{k}": inner(item(k)) for k in sorted(items)}
    pictures |= {f"fish/{f['id']}": fish_body(f["id"]) for f in book["fish"]}
    pictures |= {f"dish/{r['id']}": inner(dish(r["art"]["base"], r["art"]["protein"], r["art"]["veg"], lemon=r["kind"] != "veg" and r["art"]["base"] not in ("gravy", "soup"))) for r in book["recipes"]}
    pictures |= {f"level2/{k}": side_food(k, 66, 229, 252) for k in sorted({c["level2"] for c in cook} - {""})}
    for k in sorted({c["level1"] for c in cook} - {""}): pictures[f"level1/{k}"] = level1(k, True); pictures[f"level1/{k}/done"] = level1(k, False)
    for r in book["recipes"]:
        if r["pan"] or not r["cooker"]: pictures[f"pan/{r['id']}"] = pan(r["art"]["base"], r["art"]["protein"]); pictures[f"pan/{r['id']}/base"] = pan(r["art"]["base"], "")
    empty = [k for k, v in pictures.items() if not v]
    if empty: sys.exit(f"nothing drawn for {empty}")
    art = {k: flat(v) for k, v in pictures.items()}
    json.dump(art, open(sys.argv[1], "w"), separators=(",", ":"), ensure_ascii=False)
    print(len(art), "pictures,", sum(map(len, art.values())), "shapes")
