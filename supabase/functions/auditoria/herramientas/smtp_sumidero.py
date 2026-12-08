#!/usr/bin/env python3
"""Servidor SMTP minimo para pruebas (T21, T22): acepta cualquier mensaje y lo guarda como archivo .eml.

Uso: python3 smtp_sumidero.py PUERTO CARPETA [FALLAR_PRIMEROS]
  FALLAR_PRIMEROS: cuantos mensajes rechazar con 451 antes de aceptar (para probar reintentos).
No envia nada a ninguna parte. Solo para desarrollo local.
"""
import os
import socketserver
import sys

PUERTO = int(sys.argv[1])
CARPETA = sys.argv[2]
FALLAR = int(sys.argv[3]) if len(sys.argv) > 3 else 0
estado = {"n": 0, "intentos": 0}
os.makedirs(CARPETA, exist_ok=True)


class Manejador(socketserver.StreamRequestHandler):
    def responder(self, texto):
        self.wfile.write((texto + "\r\n").encode())
        self.wfile.flush()

    def handle(self):
        self.responder("220 sumidero ESMTP")
        remitente = ""
        destinos = []
        while True:
            linea = self.rfile.readline()
            if not linea:
                return
            orden = linea.decode("utf-8", "replace").strip()
            mayus = orden.upper()
            if mayus.startswith("EHLO"):
                self.wfile.write(b"250-sumidero\r\n250-AUTH PLAIN LOGIN\r\n250 8BITMIME\r\n")
                self.wfile.flush()
            elif mayus.startswith("HELO"):
                self.responder("250 sumidero")
            elif mayus.startswith("AUTH PLAIN"):
                self.responder("235 2.7.0 ok")
            elif mayus.startswith("AUTH LOGIN"):
                self.responder("334 VXNlcm5hbWU6")
                self.rfile.readline()
                self.responder("334 UGFzc3dvcmQ6")
                self.rfile.readline()
                self.responder("235 2.7.0 ok")
            elif mayus.startswith("MAIL FROM"):
                remitente = orden[10:]
                destinos = []
                self.responder("250 ok")
            elif mayus.startswith("RCPT TO"):
                destinos.append(orden[8:])
                self.responder("250 ok")
            elif mayus == "DATA":
                self.responder("354 fin con .")
                cuerpo = []
                while True:
                    l = self.rfile.readline()
                    if not l or l in (b".\r\n", b".\n"):
                        break
                    if l.startswith(b".."):
                        l = l[1:]
                    cuerpo.append(l)
                estado["intentos"] += 1
                if estado["intentos"] <= FALLAR:
                    self.responder("451 4.3.0 rechazado para probar reintentos")
                    continue
                estado["n"] += 1
                ruta = os.path.join(CARPETA, "mensaje_%03d.eml" % estado["n"])
                with open(ruta, "wb") as f:
                    f.write(("X-Sumidero-De: %s\r\nX-Sumidero-Para: %s\r\n" % (remitente, ",".join(destinos))).encode())
                    f.write(b"".join(cuerpo))
                self.responder("250 ok guardado")
            elif mayus == "RSET":
                self.responder("250 ok")
            elif mayus == "NOOP":
                self.responder("250 ok")
            elif mayus == "QUIT":
                self.responder("221 adios")
                return
            else:
                self.responder("250 ok")


class Servidor(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


with Servidor(("127.0.0.1", PUERTO), Manejador) as s:
    s.serve_forever()
