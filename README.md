# Homefleet

Dein Homelab als Flotte: Docker-Hosts sind Schiffe, Proxmox-Knoten Bohrinseln, Router und Switch Leuchtturm und Funkplattform. Alle Werte kommen live aus deinen Diensten.

## Starten

Du brauchst einen Rechner mit Docker und Docker Compose. Im Ordner dieser Datei:

```bash
docker compose up -d --build
```

Danach den Einrichtungscode anzeigen:

```bash
docker compose logs homefleet
```

Öffne `http://<IP des Rechners>:8080`, gib den Code ein und lege dein Passwort fest.

Ist Port 8080 belegt, ändere in `compose.yaml` die Zeile `ports` zum Beispiel auf `"8090:8080"`.

### Fertiges Image von Docker Hub

Statt selbst zu bauen, kannst du das Image laden. Es passt für amd64 und arm64, also auch für einen Raspberry Pi. Es liegt öffentlich unter [vmhomelabde/homefleet](https://hub.docker.com/r/vmhomelabde/homefleet):

```bash
echo "HOMEFLEET_IMAGE=vmhomelabde/homefleet:latest" >> .env
```

```bash
docker compose pull && docker compose up -d --no-build
```

Mit dem zweiten Befehl aktualisierst du später auch auf die neueste Version. Für weitere Docker-Hosts gilt dasselbe mit `-f compose.docker-host.yaml`.

## Dienste verbinden

Alles Weitere geht über **Verwaltung → Neue Verbindung**. „Verbindung testen“ prüft die Eingaben vor dem Speichern.

| Dienst | Adresse, Beispiel | Was du brauchst |
|---|---|---|
| Docker, dieser Rechner | `http://docker-tor:2375` | nichts, das Docker-Tor läuft schon mit |
| Docker, weitere Rechner | `http://192.168.1.12:2375` | Docker-Tor dort starten, siehe unten |
| Proxmox VE | `https://192.168.1.10:8006` | API-Token mit der Rolle PVEAuditor auf `/` |
| Beszel | `http://192.168.1.20:8090` | Konto mit Rolle „readonly“, die Systeme dafür freigeben |
| Patchhaven | `http://192.168.1.20:3000` | API-Schlüssel mit dem Recht `host: get` |
| Uptime Kuma | `http://192.168.1.20:3001` | API-Schlüssel, oder Benutzername und Passwort |
| UniFi | `https://192.168.1.1` | API-Schlüssel aus UniFi Network, meist „Zertifikat nicht prüfen“ |
| AdGuard Home | `http://192.168.1.21` | Benutzername und Passwort |
| Pi-hole ab Version 6 | `http://192.168.1.22` | App-Passwort |
| Printbuddy | `http://192.168.1.20:8000` | API-Schlüssel, falls die Anmeldung aktiv ist |
| PRTG | `https://192.168.1.30` | API-Schlüssel mit Leserecht |
| Zabbix ab Version 6.4 | `http://192.168.1.25/zabbix` | API-Token |
| Netdata | `http://192.168.1.11:19999` | nichts; „Gehört zu Host“ ordnet die Werte zu |
| Ollama | `http://192.168.1.12:11434` | ein geladenes Modell |
| Hermes Agent | `http://192.168.1.12:8642` | `API_SERVER_KEY` |

Läuft ein Dienst auf demselben Rechner, trage dessen IP im Heimnetz ein, nicht `localhost`.

Damit Werte aus mehreren Diensten beim selben Host landen, muss er überall gleich heißen, zum Beispiel `docker-01` als Name der Docker-Verbindung, in Beszel und in Patchhaven.

NAS und andere Geräte legst du unter **Verwaltung → Eigene Hosts** an.

## Weitere Docker-Hosts

Kopiere diesen Ordner auf den Rechner und erzeuge dort einen Schlüssel:

```bash
echo "GATE_KEY=$(openssl rand -hex 24)" >> .env
```

```bash
docker compose -f compose.docker-host.yaml up -d --build
```

Trage in der Verwaltung `http://<IP>:2375` und den Schlüssel aus `.env` ein.

Das Docker-Tor lässt nur Containerliste, Auslastung, Protokolle und die Systeminfo durch. Container anlegen, Befehle ausführen oder Umgebungsvariablen lesen kann darüber niemand. Der Schlüssel wird unverschlüsselt übertragen. Nutze das Tor nur im eigenen Netz oder über ein VPN.

## Aktionen erlauben

Von Haus aus liest Homefleet nur. Schalten erlaubst du je Verbindung mit „Aktionen erlauben“. Für Docker zusätzlich in der Compose-Datei beim `docker-tor` die Zeile `ACTIONS: "1"` einschalten und `docker compose up -d` ausführen. Proxmox braucht für Aktionen einen Token mit dem Recht `VM.PowerMgmt`.

Updates zeigt Homefleet an, eingespielt werden sie in Patchhaven.

## Assistent

Mit Ollama bleibt alles im Haus. Das Modell bekommt bei jeder Frage den aktuellen Zustand (Hosts, Container, Störungen, Updates, Logbuch), aber keine Schlüssel, Adressen oder Container-Protokolle, und es kann nichts schalten.

Hermes ist selbst ein Agent mit eigenen Werkzeugen, je nach Einstellung auch mit Terminal. Was er darf, begrenzt du in Hermes.

## Zugriff von außen

Stelle Homefleet nicht offen ins Internet. Empfohlen ist ein VPN. Hinter einem Reverse-Proxy mit HTTPS schaltest du in `compose.yaml` `HTTPS` und `TRUST_PROXY` ein. `TRUST_PROXY` nur dann, wenn Homefleet ausschließlich über den Proxy erreichbar ist.

## Sichern und aktualisieren

Alle Daten liegen im Volume `homefleet-data`. Darin liegt auch `secret.key`, mit dem die Zugangsdaten verschlüsselt sind: Behandle die Sicherung wie ein Passwort.

```bash
docker compose stop homefleet
```

```bash
docker run --rm -v homefleet_homefleet-data:/data -v "$PWD":/ziel alpine tar czf /ziel/homefleet-sicherung.tgz -C /data .
```

```bash
docker compose start homefleet
```

Für eine neue Version die Dateien ersetzen und erneut `docker compose up -d --build` ausführen. Die Daten bleiben erhalten.

## Passwort vergessen

```bash
docker compose exec homefleet node src/main.ts reset-password
```

```bash
docker compose restart homefleet
```

Danach steht ein neuer Einrichtungscode im Protokoll. Die Verbindungen bleiben erhalten.

## Ruckelt es im Browser?

Unter **Verwaltung → Anzeige** steht, welchen Grafikchip der Browser nutzt und ob er mitkommt. Dort wählst du auch die Grafikstufe, bis hin zu „Ohne 3D“. Steht dort SwiftShader, llvmpipe oder „Basic Render“, rechnet der Prozessor statt der Grafikkarte: Schalte dann im Browser die Hardwarebeschleunigung ein.

## Grenzen dieser Version

- Die 3D-Szene zeigt die ersten 20 Hosts mit je 60 Containern. Alle weiteren stehen unter „Dienste“.
- Ein Konto für alle, keine Benutzerrollen.
- Keine Benachrichtigungen per Mail oder Push.
- Verlauf der Hosts: 14 Tage, ein Wert je Minute.

## Entwickeln

Der Server ist TypeScript, das Node ab 22.18 direkt ausführt, ohne Laufzeit-Abhängigkeiten. Die Oberfläche in `web/` ist JavaScript mit three.js.

```bash
npm install && npm run check && npm test
```

Ein neuer Dienst ist ein Objekt vom Typ `Plugin` (`src/types.ts`) mit `poll`, eingetragen in `src/plugins/index.ts`. Das Formular in der Verwaltung entsteht daraus von selbst. Für eine eigene Kachel und Station kommt je ein Eintrag in `web/app.js` (`SV`) und `web/stations.js` dazu.

### Neue Version veröffentlichen

Version in `package.json` erhöhen, committen und dann einen passenden Tag hochladen, zum Beispiel `v1.0.1`. Der Workflow `.github/workflows/docker.yml` testet, baut und lädt das Image zu Docker Hub hoch. Von Hand startest du ihn unter **Actions → Docker-Image → Run workflow**.
