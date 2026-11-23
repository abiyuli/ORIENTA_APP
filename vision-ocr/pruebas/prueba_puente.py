"""Prueba del puente BLE v2.1 sin Bluetooth (bless falso). Uso: python prueba_puente.py ../src"""
import sys, types, json, time
b = types.ModuleType("bless")
for n in ("BlessServer","BlessGATTCharacteristic","GATTCharacteristicProperties","GATTAttributePermissions"):
    setattr(b, n, type(n,(object,),{}))
sys.modules["bless"] = b
sys.path.insert(0, sys.argv[1])
import puente_ble as P

enviados = []
class Car: value=None
class Srv:
    c = Car()
    def get_characteristic(self,u): return self.c
    def update_value(self,s,u): enviados.append(self.c.value.decode())
class Loop:
    def call_soon_threadsafe(self,f,*a): f(*a)
    def call_later(self,t,f,*a): f(*a)
P._srv, P._loop = Srv(), Loop(); P._listo.set()
def app(t): P._al_escribir(None, t.encode())
def js(): return [json.loads(x) for x in enviados if x.startswith("{")]
def ok(c, m): print(("OK   " if c else "FALLA"), m); assert c, m

ok(P.modo_actual("estacion") == "estacion" and not P.conectado(), "sin app: modo de prueba, no conectada")
app("HOLA"); ok("ORIENTA_READY:v2.1" in enviados and P.conectado(), "saludo v2.1 y app conectada")
enviados.clear()
app("OBJETIVO:pt_64ba9932fc92"); app("MODO:ESTACION")
ok(P.objetivo()=="pt_64ba9932fc92" and P.modo_actual()=="estacion", "modo y objetivo")
ok(js()==[{"t":"modo","modo":"estacion","objetivo":"pt_64ba9932fc92"}], "ack del modo")
enviados.clear(); app("MODO:estacion"); ok(enviados==[], "reenvío cada 10 s sin respuesta")
P._t_ultima_orden -= 46; ok(P.modo_actual()=="reposo", "sin órdenes 45 s -> reposo")
app("MODO:anden"); ok(P.modo_actual()=="anden", "vuelve con la app")
enviados.clear()
for _ in range(6): P.publicar_personal("der")
ok(enviados==[], "personal ATU no se manda solo")
app("PERSONAL"); ok(js()[-1]=={"t":"personal","dir":"der"}, "personal si se pregunta")
enviados.clear()
for _ in range(5): P.publicar_podotactil("libre","frente",avisar_libre=False)
ok(enviados==[], "podotactil libre callada en camino")
P.reiniciar_estados()
for _ in range(5): P.publicar_podotactil("libre","frente",avisar_libre=True)
ok(js()==[{"t":"podotactil","estado":"libre","dir":"frente"}], "podotactil libre en anden")
enviados.clear()
P.publicar_letrero("Embarque Norte 1","1",dir_="izq",punto="pt_64ba9932fc92",nombre="Embarque Norte 1 (Línea A)",rutas="A",coincide=True)
P.publicar_letrero("Embarque Norte 1",True,dir_="izq",punto="pt_64ba9932fc92",nombre="x")
m=js(); ok(len(m)==1 and m[0]["coincide"] is True and m[0]["rutas"]=="A", "letrero con punto, sin repetir")
ok(max(len(x.encode()) for x in enviados) < 240, "cabe en un paquete BLE (%d bytes)" % len(enviados[0].encode()))
enviados.clear(); P.publicar_letrero("", False, pedido_por_app=True); ok(js()==[{"t":"letrero","texto":""}], "LEER sin letrero")
enviados.clear(); P.publicar_camino(True,["persona"],filtrado=True); P.publicar_estado("a","b","c")
ok(js()==[{"t":"camino","estado":"obstruido","causas":["persona"]}], "camino sí, estado v1.2 apagado")
app("LEER"); ok(P.pedido("LEER"), "LEER llega al bucle")
app("CENTRO:ct_2e327e2c5709"); ok(P.orden_con_prefijo("CENTRO:")=="ct_2e327e2c5709", "CENTRO respeta mayúsculas")
enviados.clear(); app("MODO:volar"); ok(P.modo_actual()=="anden" and enviados==[], "modo desconocido se ignora")
print("todo bien")
enviados.clear(); P.reiniciar_estados()
P.publicar_letrero("Embarque Norte 1",True,punto="pt_64ba9932fc92",nombre="Embarque Norte 1 (Línea A)")
P.publicar_letrero("Embarque Norte",True)
P.publicar_letrero("Embarque Sur 2",True)
m=js(); ok([x["texto"] for x in m]==["Embarque Norte 1","Embarque Sur 2"], "lectura a medias no se repite; otro letrero sí")
enviados.clear(); P.publicar_letrero("Embarque Norte",True,pedido_por_app=True); ok(len(js())==1, "con LEER se responde igual")
print("todo bien 2")
