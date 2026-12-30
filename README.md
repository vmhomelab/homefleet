<div align="center">

# ⚓ Homefleet

**Dein Homelab als Flotte auf hoher See.**

Docker-Hosts sind Schiffe, Container stehen als Container an Deck, Proxmox-Knoten sind Bohrinseln.<br>
Alle Werte kommen live aus deinen Diensten.

[![Version auf Docker Hub](https://img.shields.io/docker/v/vmhomelabde/homefleet?sort=semver&label=Docker%20Hub&color=2a8c99)](https://hub.docker.com/r/vmhomelabde/homefleet)
![amd64 und arm64](https://img.shields.io/badge/Plattform-amd64%20%7C%20arm64-3d5a66)

[Schnellstart](#schnellstart) · [Dienste verbinden](#dienste-verbinden) · [Weitere Docker-Hosts](#weitere-docker-hosts) · [Sicherheit](#sicherheit) · [Hilfe](#hilfe)

![Die Flotte: Schiffe, Bohrinseln, Leuchtturm und Funkplattform auf dem Meer, darunter die Kacheln der Dienste](docs/flotte.jpg)

</div>

## Was du siehst

| Im Homelab | Auf dem Wasser |
|---|---|
| Docker-Host | Containerschiff, jeder Container steht an Deck |
| Proxmox-Knoten | Bohrinsel mit VMs und CTs |
| Router | Leuchtturm |
| Switch | Funkplattform |
| NAS | Tankinsel, ein Tank je Datenträger |
| Störung | orange markiert, mit Meldung und Quelle |

Klicke dich hinein: von der Flotte auf ein Schiff und von dort in den einzelnen Container. Drinnen sieht es je nach Dienst anders aus.

| | |
|---|---|
| ![Ein Docker-Host als Schiff mit beschrifteten Containern](docs/schiff.jpg) **An Bord:** Auslastung, Updates und Hinweise des Hosts | ![Der geöffnete Jellyfin-Container mit kleinem Kinosaal](docs/container.jpg) **Im Container:** Werte, Protokoll, Starten und Stoppen |
| ![Pi-hole als Boje unter einer Kuppel, daneben die DNS-Auswertung](docs/pihole.jpg) **Pi-hole:** Anfragen als Boote an der Schleuse | ![Uptime Kuma mit Radarschirm und Herzschlag je Dienst](docs/uptime-kuma.jpg) **Uptime Kuma:** Erreichbarkeit auf dem Radar |

<sub>Die Bilder zeigen Beispieldaten.</sub>

## Was es kann

- **Ein Blick für alles:** Hosts, Container, VMs, Netzwerk, DNS-Filter, Updates, Sicherungen und 3D-Drucker auf einer Seite.
- **Einrichten im Browser:** Verbindungen legst du in der Verwaltung an und testest sie vor dem Speichern.
- **Fragen stellen:** Mit Ollama oder Hermes beantwortet ein Assistent Fragen wie „Was ist gerade los?“.
- **Erst lesen, dann schalten:** Starten, Stoppen und Pausieren gibt es nur, wenn du es je Verbindung erlaubst.
- **Auch auf dem Handy:** Die Oberfläche passt sich an, auf Wunsch ganz ohne 3D.
- **Genügsam auf dem Server:** Die 3D-Ansicht rechnet der Browser, der Server sammelt nur Werte.

## Schnellstart

Du brauchst einen Rechner mit Docker und Docker Compose. Ein Raspberry Pi mit 64-Bit-System reicht.

**1. Ordner anlegen**

```bash
mkdir -p ~/homefleet && cd ~/homefleet
```

**2. Diese Datei dort als `compose.yaml` speichern**

```yaml
name: homefleet
services:
  homefleet:
    image: vmhomelabde/homefleet:latest
    restart: unless-stopped
    ports: ["8080:8080"]
    volumes: ["homefleet-data:/data"]
    environment:
      TZ: Europe/Berlin
    networks: [default, docker-api]
    tmpfs: [/tmp]
    read_only: true
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]

  # Gibt vom Docker-Socket nur frei, was Homefleet braucht.
  docker-tor:
    image: vmhomelabde/homefleet:latest
    command: ["node", "src/docker-gate.ts"]
    user: "0"
    restart: unless-stopped
    environment:
      PORT: "2375"
      # ACTIONS: "1"   # nur, wenn Homefleet Container starten und stoppen darf
    volumes: ["/var/run/docker.sock:/var/run/docker.sock"]
    networks: [docker-api]
    read_only: true
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]

networks:
  docker-api:
    internal: true

volumes:
  homefleet-data:
```

**3. Starten**

```bash
docker compose up -d
```

**4. Einrichtungscode anzeigen**

```bash
docker compose logs homefleet
```

**5.** Öffne `http://<IP des Rechners>:8080`, gib den Code ein und lege dein Passwort fest.

**6.** Verbinde unter **Verwaltung → Neue Verbindung → Docker** den ersten Host mit der Adresse `http://docker-tor:2375`. Dein erstes Schiff läuft ein.

Ist Port 8080 belegt, ändere die Zeile `ports` zum Beispiel auf `"8090:8080"`.

### Aktualisieren

```bash
docker compose pull && docker compose up -d
```

Deine Daten bleiben erhalten.

## Dienste verbinden

Alles geht über **Verwaltung → Neue Verbindung**. „Verbindung testen“ prüft die Eingaben vor dem Speichern.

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

- Läuft ein Dienst auf demselben Rechner, trage dessen IP im Heimnetz ein, nicht `localhost`.
- Ein Host muss überall gleich heißen, zum Beispiel `docker-01` als Name der Docker-Verbindung, in Beszel und in Patchhaven. Nur so landen alle Werte beim selben Schiff.
- NAS und andere Geräte legst du unter **Verwaltung → Eigene Hosts** an.

## Weitere Docker-Hosts

Auf jedem weiteren Rechner läuft nur das kleine Docker-Tor. Lege dort einen Ordner an und erzeuge einen Schlüssel:

```bash
mkdir -p ~/homefleet-tor && cd ~/homefleet-tor
```

```bash
echo "GATE_KEY=$(openssl rand -hex 24)" >> .env
```

Speichere im selben Ordner diese `compose.yaml`:

```yaml
name: homefleet-tor
services:
  docker-tor:
    image: vmhomelabde/homefleet:latest
    command: ["node", "src/docker-gate.ts"]
    user: "0"
    restart: unless-stopped
    ports: ["2375:2375"]
    environment:
      PORT: "2375"
      GATE_KEY: ${GATE_KEY:?Bitte GATE_KEY in der Datei .env setzen}
      # ACTIONS: "1"
    volumes: ["/var/run/docker.sock:/var/run/docker.sock"]
    read_only: true
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
```

```bash
docker compose up -d
```

Trage danach in der Verwaltung `http://<IP>:2375` und den Schlüssel aus `.env` ein.

## Aktionen erlauben

Von Haus aus liest Homefleet nur. Schalten erlaubst du je Verbindung mit „Aktionen erlauben“. Zusätzlich gilt:

- **Docker:** Beim `docker-tor` die Zeile `ACTIONS: "1"` einschalten und `docker compose up -d` ausführen.
- **Proxmox:** Der Token braucht das Recht `VM.PowerMgmt`.

Updates zeigt Homefleet nur an, eingespielt werden sie in Patchhaven.

## Assistent

Mit **Ollama** bleibt alles im Haus. Das Modell bekommt bei jeder Frage den aktuellen Zustand: Hosts, Container, Störungen, Updates und Logbuch. Schlüssel, Adressen und Container-Protokolle bekommt es nicht, und es kann nichts schalten.

**Hermes** ist selbst ein Agent mit eigenen Werkzeugen, je nach Einstellung auch mit Terminal. Was er darf, begrenzt du in Hermes.

## Sicherheit

- **Nicht offen ins Internet stellen.** Empfohlen ist ein VPN.
- **Reverse-Proxy mit HTTPS:** Setze beim Dienst `homefleet` unter `environment` die Werte `HTTPS: "1"` und `TRUST_PROXY: "1"`. `TRUST_PROXY` nur, wenn Homefleet ausschließlich über den Proxy erreichbar ist.
- **Docker-Tor:** Es lässt nur Containerliste, Auslastung, Protokolle und die Systeminfo durch. Container anlegen, Befehle ausführen oder Umgebungsvariablen lesen kann darüber niemand. Der Schlüssel wird unverschlüsselt übertragen, nutze das Tor also nur im eigenen Netz oder über ein VPN.
- **Zugangsdaten:** Sie liegen verschlüsselt auf dem Server und werden nie an den Browser zurückgegeben.

## Daten sichern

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

## Hilfe

<details>
<summary><b>Es ruckelt im Browser</b></summary>

Meist ist die Hardwarebeschleunigung aus. Unter **Verwaltung → Anzeige** steht, welchen Grafikchip der Browser nutzt und ob er mitkommt. Dort wählst du auch die Grafikstufe, bis hin zu „Ohne 3D“. Steht dort SwiftShader, llvmpipe oder „Basic Render“, rechnet der Prozessor statt der Grafikkarte: Schalte dann im Browser die Hardwarebeschleunigung ein.

</details>

<details>
<summary><b>Passwort vergessen</b></summary>

```bash
docker compose exec homefleet node src/main.ts reset-password
```

```bash
docker compose restart homefleet
```

Danach steht ein neuer Einrichtungscode im Protokoll. Die Verbindungen bleiben erhalten.

</details>

<details>
<summary><b>Grenzen dieser Version</b></summary>

- Die 3D-Szene zeigt die ersten 20 Hosts mit je 60 Containern. Alle weiteren stehen unter „Dienste“.
- Ein Konto für alle, keine Benutzerrollen.
- Keine Benachrichtigungen per Mail oder Push.
- Verlauf der Hosts: 14 Tage, ein Wert je Minute.

</details>

## Entwickeln

Der Server ist TypeScript, das Node ab 22.18 direkt ausführt, ohne Laufzeit-Abhängigkeiten. Die Oberfläche in `web/` ist JavaScript mit three.js.

```bash
npm install && npm run check && npm test
```

Ein neuer Dienst ist ein Objekt vom Typ `Plugin` (`src/types.ts`) mit `poll`, eingetragen in `src/plugins/index.ts`. Das Formular in der Verwaltung entsteht daraus von selbst. Für eine eigene Kachel und Station kommt je ein Eintrag in `web/app.js` (`SV`) und `web/stations.js` dazu.

Aus dem Quellcode bauen und starten:

```bash
docker compose up -d --build
```

<details>
<summary><b>Neue Version veröffentlichen</b></summary>

Version in `package.json` erhöhen, committen und dann einen passenden Tag hochladen, zum Beispiel `v1.1.0`. Der Workflow `.github/workflows/docker.yml` testet, baut und lädt das Image zu Docker Hub hoch. Von Hand startest du ihn unter **Actions → Docker-Image → Run workflow**.

</details>
