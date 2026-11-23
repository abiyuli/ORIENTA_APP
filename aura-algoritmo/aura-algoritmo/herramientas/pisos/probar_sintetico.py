import math, random, sys
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from detector import Detector
FS=50; dt=1/FS
def corre(sig, semilla=0):
    d=Detector(); ev=[]
    for i,a in enumerate(sig):
        r=d.process(a,dt,i*dt)
        if r is not None: ev.append((round(i*dt,1),round(r,2)))
    return ev
def ruido(n,s,b=0.05,rnd=None): return [b+rnd.gauss(0,s) for _ in range(n)]
def ascensor(h, amax=0.8, tacc=1.5, rnd=None, quieto=6):
    vmax=amax*tacc; dacc=vmax*tacc  # distancia en acel+decel
    tcr=(abs(h)-dacc)/vmax; s=1 if h>0 else -1
    sig=ruido(int(quieto*FS),0.03,rnd=rnd)
    rampa=lambda n: [0.5-0.5*math.cos(math.pi*min(1,i/(0.5*FS),(n-i)/(0.5*FS))) for i in range(n)]
    n=int((tacc+0.5)*FS)
    sig+= [0.05+s*amax*w+rnd.gauss(0,0.03) for w in rampa(n)]
    sig+= ruido(int(tcr*FS),0.04,rnd=rnd)
    sig+= [0.05-s*amax*w+rnd.gauss(0,0.03) for w in rampa(n)]
    sig+= ruido(int(quieto*FS),0.03,rnd=rnd)
    return sig
casos={}
for semilla in range(20):
    R=random.Random(semilla)
    casos.setdefault('quieto 5 min',[]).append(corre([0.05+0.0002*i/FS+R.gauss(0,0.04) for i in range(300*FS)]))
    casos.setdefault('ascensor +10.5 m',[]).append(corre(ascensor(10.5,rnd=R)))
    casos.setdefault('ascensor -3.5 m',[]).append(corre(ascensor(-3.5,amax=0.6,tacc=1.2,rnd=R)))
    casos.setdefault('caminar 2 min',[]).append(corre(ruido(3*FS,0.03,rnd=R)+[0.05+2.0*math.sin(2*math.pi*1.9*i/FS)+R.gauss(0,0.4) for i in range(120*FS)]))
    bus=ruido(3*FS,0.03,rnd=R)
    for i in range(300*FS):
        a=0.05+R.gauss(0,0.35)
        if R.random()<0.002: a+=R.choice([-1,1])*R.uniform(1,4)
        bus.append(a)
    casos.setdefault('bus 5 min',[]).append(corre(bus))
    sent=ruido(3*FS,0.03,rnd=R)
    for k in range(10):
        sent+= [0.05-1.5+R.gauss(0,0.05) for _ in range(int(0.4*FS))]+[0.05+1.5+R.gauss(0,0.05) for _ in range(int(0.4*FS))]+ruido(4*FS,0.03,rnd=R)
    casos.setdefault('sentarse/pararse x10',[]).append(corre(sent))
    # quieto con mano temblando y lento balanceo vertical 0.1 Hz
    casos.setdefault('balanceo lento 3 min',[]).append(corre([0.05+0.25*math.sin(2*math.pi*0.1*i/FS)+R.gauss(0,0.05) for i in range(180*FS)]))
for k,v in casos.items():
    n=[len(e) for e in v]; hs=[e[0][1] for e in v if e]
    print(f"{k:24} eventos/rep: {n}  alturas: {sorted(set(hs))[:6]}")
