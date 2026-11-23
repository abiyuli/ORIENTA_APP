"""
preparar_central.py — arma el mapa interior de la ESTACIÓN CENTRAL a partir del recorrido de
Gustavo (21/11/2026, app de mapeo anterior) y lo pone en los TRES mapas que usan juntos la
app y la Raspberry (como preparar_mapa.py).

Uso (desde la carpeta del repo):
    python datos/mapas-interiores/preparar_central.py  aura_mapas_gustavo_.json  [--solo-revisar]

Modelo (lo que contaron Gustavo y Yuliana el 22/11/2026):
  - 10 embarques: 5 Norte (1-5) y 5 Sur (6-10), con sus líneas en el nombre;
  - 6 salidas comunes que dan al pasillo principal: 3 en el andén norte y 3 en el sur;
  - un pasillo que une norte y sur (al fondo, junto a Norte 1 / Sur 10);
  - una curva en U al otro extremo (Sur 6 <-> Norte 5), que confirma la grabación de Yuliana del 18/11.
Cada andén es un pasillo RECTO (ajustado a lo medido) con una rama de 1,2 m a cada embarque
(del lado de los buses) o salida (del lado del pasillo principal): así no salen giros
inventados por la deriva de los sensores ("zigzag"). La curva se da en dos giros, nunca
como "media vuelta" (que una persona ciega entendería como regresar).
Las posiciones vienen del recorrido principal de Gustavo; dos salidas que quedaron en un
orden imposible se reubican según sus recorridos de cada andén (ver comentarios).
"""
import argparse, json, math, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import preparar_mapa as pm
ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("export", help="export de Gustavo con la zona zn_fc7e19adba4f")
ap.add_argument("--base", default=str(pm.FUENTE))
ap.add_argument("--solo-revisar", action="store_true")
ARGS = ap.parse_args()
EXPORT = ARGS.export
CENTRO = "ct_de62856626b3"          # "Estación central" del mapa
GPS_CENTRAL = {"lat": -12.0578636, "lng": -77.0359335, "accuracy_m": 10.678}  # Gustavo en la estación, 21/11
g=json.load(open(EXPORT, encoding='utf-8'))
gz=[z for c in g['centros'] for z in c['zonas'] if z['id']=='zn_fc7e19adba4f'][0]
G={p['nombre']:p for p in gz['puntos']}
xy=lambda n:(G[n]['x'],G[n]['y'])
def entre(a,b,f): return (a[0]+(b[0]-a[0])*f, a[1]+(b[1]-a[1])*f)
# nombre final, tipo, coordenada (Gustavo, recorrido principal 21/11)
P={}
def pt(clave,nombre,tipo,c,src): P[clave]=dict(nombre=nombre,tipo=tipo,x=round(c[0],3),y=round(c[1],3),src=src)
pt('origen','Inicio junto al Embarque Norte 4','origen',xy('Origen'),'Origen')
pt('N5','Embarque Norte 5 (8, 9)','destino',xy('Embarque Norte 5 8 9'),'Embarque Norte 5 8 9')
pt('N4','Embarque Norte 4 (Línea C)','destino',xy('Embarque norte C'),'Embarque norte C')
pt('N3','Embarque Norte 3 (Línea A)','destino',xy('Embarque Norte 3 A'),'Embarque Norte 3 A')
pt('N2','Embarque Norte 2 (B, D, 11)','destino',xy('Embarque norte 2 D 11'),'Embarque norte 2 D 11')
pt('N1','Embarque Norte 1 (5, SXN)','destino',xy('Embarque 1 5 SXN'),'Embarque 1 5 SXN')
pt('S10','Embarque Sur 10 (B, 6, 7, 8)','destino',xy('Embarque Sur 10 B 6 7 8'),'Embarque Sur 10 B 6 7 8')
pt('S9','Embarque Sur 9 (1, 5, 12)','destino',xy('Embarque Sur 9 1 5 12'),'Embarque Sur 9 1 5 12')
pt('S8','Embarque Sur 8 (Línea C)','destino',xy('Embarque Sur 8 C'),'Embarque Sur 8 C')
pt('S7','Embarque Sur 7','destino',xy('Embarque Sur 7'),'Embarque Sur 7')
pt('S6','Embarque Sur 6','destino',xy('Embarque Sur 6'),'Embarque Sur 6')
pt('SN1','Salida Norte 1','referencia',xy('Salida común 6 (Norte)'),'Salida común 6 (Norte)')
pt('SN2','Salida Norte 2','referencia',xy('Salida común'),'Salida común')
# Salida Norte 3: el recorrido "Norte (solo)" la pone entre Norte 3 y Norte 2, a 7,5 m de Norte 2;
# el recorrido principal la dejó 6,6 m más allá de Norte 2 (orden imposible): se respeta el orden.
f=1-7.5/hypot if (hypot:=math.dist(xy('Embarque Norte 3 A'),xy('Embarque norte 2 D 11'))) else 0.5
pt('SN3','Salida Norte 3','referencia',entre(xy('Embarque Norte 3 A'),xy('Embarque norte 2 D 11'),f),'Salida común 2 (reubicada)')
pt('SS1','Salida Sur 1','referencia',xy('Salida común 3 (En sur)'),'Salida común 3 (En sur)')
# Salida Sur 2: el recorrido "Sur" la pone entre Sur 8 y Sur 7 a 6,3 m de Sur 8 (de 20,6 m);
# en el principal quedó más allá de Sur 7.
pt('SS2','Salida Sur 2','referencia',entre(xy('Embarque Sur 8 C'),xy('Embarque Sur 7'),6.3/20.6),'Salida común 4 (reubicada)')
pt('SS3','Salida Sur 3','referencia',xy('Salida común 5 (En sur)'),'Salida común 5 (En sur)')
pt('CXN','Pasillo que une norte y sur','referencia',entre(xy('Conexión Pasillo Norte a Sur'),xy('Conexión Pasillo de Sur a Norte'),0.5),'Conexión Pasillo Norte a Sur + de Sur a Norte (2,3 m: el mismo pasillo)')
pt('CXS','Pasillo que une norte y sur, lado sur','referencia',xy('Conexión Pasillo de Sur a Norte'),'Conexión Pasillo de Sur a Norte')
pt('CVS','Curva, lado sur','referencia',xy('Conexión Curva de Sur a Norte'),'Conexión Curva de Sur a Norte')
pt('CVN','Curva, lado norte','referencia',xy('Conexión Curva de Norte a Sur'),'Conexión Curva de Norte a Sur')
cadenas=[
 ['N5','SN1','origen','N4','SN2','N3','SN3','N2','CXN','N1'],   # andén norte, de la curva al fondo
 ['S10','S9','SS1','S8','SS2','S7','SS3','S6'],                  # andén sur
 ['CXN','CXS','S10'],                                            # pasillo que une norte y sur
 ['S6','CVS','CVN','N5'],                                        # la curva
]
def rumbo(a,b): return math.degrees(math.atan2(b['x']-a['x'],b['y']-a['y']))%360
RAMA=1.2
AHORA='2026-11-22T15:00:00.000Z'
def pca(keys):
    pts=[(P[k]['x'],P[k]['y']) for k in keys]; n=len(pts)
    cx=sum(p[0] for p in pts)/n; cy=sum(p[1] for p in pts)/n
    sxx=sum((p[0]-cx)**2 for p in pts); syy=sum((p[1]-cy)**2 for p in pts); sxy=sum((p[0]-cx)*(p[1]-cy) for p in pts)
    a=0.5*math.atan2(2*sxy,sxx-syy); ex,ey=math.cos(a),math.sin(a)
    if ey>0: ex,ey=-ex,-ey      # eje hacia el sur (s crece hacia el fondo, donde está el pasillo que une)
    return (cx,cy),(ex,ey),(-ey,ex)
puntos=[]; con=[]
def add(id_,nombre,tipo,x,y,**extra):
    puntos.append(dict(id=id_,nombre=nombre,tipo=tipo,x=round(x,3),y=round(y,3),z=0,nivel=0,createdAt=AHORA,**extra)); return id_
def unir(a,b):
    A=next(p for p in puntos if p['id']==a); B=next(p for p in puntos if p['id']==b)
    con.append(dict(id=f'cx_central_{len(con)+1}',puntoAId=a,puntoBId=b,distancia=round(math.dist((A['x'],A['y']),(B['x'],B['y'])),3),createdAt=AHORA))
lados={
 'norte':dict(keys=['SN1','origen','N4','SN2','N3','SN3','N2','CXN','N1'],lado_emb=+1),
 'sur':  dict(keys=['S6','SS3','S7','SS2','S8','SS1','S9','S10'],lado_emb=-1),
}
nodo_de={}
for lado,cfg in lados.items():
    (cx,cy),(ex,ey),(nx,ny)=pca(cfg['keys'])
    cfg['eje']=((cx,cy),(ex,ey),(nx,ny))
    orden=sorted(cfg['keys'],key=lambda k:(P[k]['x']-cx)*ex+(P[k]['y']-cy)*ey)
    prev=None; k=0
    for key in orden:
        p=P[key]; s=(p['x']-cx)*ex+(p['y']-cy)*ey
        sx,sy=cx+s*ex,cy+s*ey
        if key=='origen':
            nid=add('pt_central_entrada',p['nombre'],'origen',sx,sy)
        else:
            k+=1
            emb=p['tipo']=='destino'; sal=p['nombre'].startswith('Salida')
            nid=add(f'pt_central_{key}_p',f'Pasillo {lado} {k}','referencia',sx,sy,interno=True,frenteA=f'pt_central_{key}')
            if key in('CXN',):
                d=-cfg['lado_emb']   # el pasillo que une sale del lado de las salidas
                add(f'pt_central_{key}',p['nombre'],'referencia',p['x'],p['y'])
            else:
                d=cfg['lado_emb'] if emb else -cfg['lado_emb']
                add(f'pt_central_{key}',p['nombre'],p['tipo'],sx+d*RAMA*nx,sy+d*RAMA*ny)
            unir(nid,f'pt_central_{key}')
        if prev: unir(prev,nid)
        prev=nid; nodo_de[key]=nid
    cfg['extremo_norte']=nodo_de[orden[0]]
# Norte 5: en la curva, más allá de la Salida Norte 1 (lo marca el recorrido; su rama hacia los buses)
add('pt_central_N5',P['N5']['nombre'],'destino',P['N5']['x'],P['N5']['y'])
# pasillo que une norte y sur: lado norte -> lado sur -> pasillo sur frente a Sur 10
unir('pt_central_CXN',nodo_de['S10'])
# la curva: extremo norte del andén sur -> curva -> Norte 5 -> extremo norte del andén norte
# La curva es una U (así la caminaron Gustavo y Yuliana): se sigue la pared, NO se da media vuelta.
# Entre "Curva, lado sur" y "Curva, lado norte" se agrega el tramo de arriba de la U, de modo que la
# vuelta completa (~150°) se dé en dos giros iguales a la derecha.
def rumbo_xy(a,b): return math.degrees(math.atan2(b[0]-a[0],b[1]-a[1]))
S6n=next(p for p in puntos if p['id']==nodo_de['S6'])
cvs=(P['CVS']['x'],P['CVS']['y']); cvn=(P['CVN']['x'],P['CVN']['y']); n5=(P['N5']['x'],P['N5']['y'])
h1=rumbo_xy((S6n['x'],S6n['y']),cvs); h3=rumbo_xy(cvn,n5)
giro=((h3-h1+180)%360)-180; hm=math.radians(h1+giro/2)
u=(math.sin(hm),math.cos(hm)); v=(math.sin(math.radians(h3)),math.cos(math.radians(h3)))
# intersección: cvs + t*u = cvn - r*v
det=u[0]*(-v[1])-u[1]*(-v[0]); dx,dy=cvn[0]-cvs[0],cvn[1]-cvs[1]
t=(dx*(-v[1])-dy*(-v[0]))/det
arriba=(cvs[0]+3.0*u[0],cvs[1]+3.0*u[1])   # la parte de arriba de la U: ~3 m, el ancho del pasillo
add('pt_central_CVS',P['CVS']['nombre'],'referencia',*cvs)
add('pt_central_CVA','Curva, parte de arriba','referencia',*arriba,interno=True)
add('pt_central_CVN',P['CVN']['nombre'],'referencia',*cvn)
unir(nodo_de['S6'],'pt_central_CVS'); unir('pt_central_CVS','pt_central_CVA'); unir('pt_central_CVA','pt_central_CVN')
unir('pt_central_CVN','pt_central_N5'); unir('pt_central_N5',nodo_de['SN1'])
zona=dict(id='zn_central_rev',nombre='Estación Central · recorrido de Gustavo 21/11/2026 (revisado)',basadoEn='zn_fc7e19adba4f',
  revision=dict(fecha=AHORA,modelo='dos andenes con pasillo recto + rama a cada puerta; pasillo que une al fondo; curva al norte',rama_m=RAMA,escala=1,
    fuentes=['Gustavo 21/11: recorrido principal (posiciones y nombres)','Gustavo 21/11: recorridos norte y sur (orden de salidas)','Yuliana 18/11: confirma la curva que une los dos andenes'],
    herramienta='datos/mapas-interiores/preparar_central.py'),
  origen=dict(lat=-12.0575251,lng=-77.0359402,accuracy_m=34.9),puntos=puntos,conexiones=con,createdAt=AHORA)

base = json.loads(Path(ARGS.base).read_text(encoding="utf-8"))
centro = next(c for c in base["centros"] if c["id"] == CENTRO)
centro["geolocalizacion_outdoor"] = GPS_CENTRAL
centro["zonas"] = [zona] + [z for z in centro.get("zonas", []) if z["id"] != zona["id"]]
pm.comprobar(zona)
base["generado"] = pm.ahora_iso()
print(f"Estación Central: {len(puntos)} puntos ({sum(p['tipo'] == 'destino' for p in puntos)} embarques), "
      f"{len(con)} conexiones, {sum(c['distancia'] for c in con):.0f} m de grafo. GPS {GPS_CENTRAL['lat']}, {GPS_CENTRAL['lng']}.")
if ARGS.solo_revisar:
    print("(--solo-revisar: no se escribió nada)")
else:
    texto = json.dumps(base, ensure_ascii=False, indent=2) + "\n"
    for d in pm.DESTINOS:
        if d.parent.exists():
            d.write_text(texto, encoding="utf-8"); print("  escrito", d)
