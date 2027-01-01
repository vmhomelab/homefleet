<div align="center">

# ⚓ Homefleet

**Your homelab as a fleet on the high seas.**

Docker hosts are ships, containers sit on deck as containers, Proxmox nodes are oil rigs.<br>
All values come live from your services.

[![Version on Docker Hub](https://img.shields.io/docker/v/vmhomelabde/homefleet?sort=semver&label=Docker%20Hub&color=2a8c99)](https://hub.docker.com/r/vmhomelabde/homefleet)
![amd64 and arm64](https://img.shields.io/badge/platform-amd64%20%7C%20arm64-3d5a66)

[Quick start](#quick-start) · [Connect services](#connect-services) · [More Docker hosts](#more-docker-hosts) · [Security](#security) · [Help](#help)

![The fleet: ships, oil rigs, a lighthouse and a radio platform at sea, with service tiles below](docs/flotte.jpg)

</div>

## What you see

| In your homelab | On the water |
|---|---|
| Docker host | Container ship with every container on deck |
| Proxmox node | Oil rig with its VMs and CTs |
| Router | Lighthouse |
| Switch | Radio platform |
| NAS | Tank island, one tank per disk |
| Outage | Highlighted in orange, with message and source, and a storm builds up |
| Maintenance | Yellow and black barrier tape and a yellow warning light |
| Network traffic | Boats: the more data, the more of them (off by default) |
| Current backups | Lifeboat on the ship or rig; without one it flies a yellow and black warning flag. Point at the flag to see what lacks a backup, or open the host |
| Running backup | A freighter sails from the host to its storage |
| New container | A crane lifts it on board |
| Sleeping host | Lies dark in the water until you wake it |
| Dependency | A purple line that glows orange when the cause fails |
| Time of day | Sunrise, daylight, sunset and night |
| Power failure | The fleet runs on emergency lights |
| Weather in Home Assistant | Rain, snow, fog or thunderstorm over the sea |

Click your way in: from the fleet to a ship, and from there into a single container. Each one looks different inside, depending on the service.

| | |
|---|---|
| ![A Docker host as a ship with labelled containers](docs/schiff.jpg) **On board:** load, updates and warnings for the host | ![The opened Jellyfin container with a small cinema](docs/container.jpg) **Inside a container:** metrics, log, start and stop |
| ![Pi-hole as a buoy under a dome, next to its DNS statistics](docs/pihole.jpg) **Pi-hole:** queries as boats at the lock | ![Uptime Kuma with a radar screen and a heartbeat per service](docs/uptime-kuma.jpg) **Uptime Kuma:** availability on the radar |

<sub>The screenshots show sample data.</sub>

## Features

- **Everything at a glance:** hosts, containers, VMs, network, DNS filters, updates, backups and 3D printers on one page.
- **Set up in the browser:** add connections in the admin area and test them before saving.
- **Tells you when something breaks:** messages through ntfy, Telegram, Discord, e-mail or a webhook, with quiet hours.
- **One cause, one message:** tell Homefleet what depends on what, and a failed NAS no longer sends ten messages.
- **Power and cost:** consumption per host from smart plugs, Home Assistant or your UPS, with cost per month.
- **Energy view:** see where your power comes from right now. Solar, battery and grid feed glowing sea cables to every host, and you can play back each of the last 30 days.
- **Backup overview:** which VMs and CTs have no backup, and which backups are too old.
- **Wake-on-LAN:** wake a sleeping host from its panel.
- **Weekly report:** outages, availability, storage, backups and power in one message.
- **Looks ahead:** warns before a disk is full, with limits you set for each host.
- **Network globe:** fly from your fleet to a globe that shows throughput, clients and DNS filters of UniFi, AdGuard and Pi-hole, and the countries your VPN devices and remote streams connect from. Requests sail through Traefik or Nginx Proxy Manager to their services, broken routes stand out.
- **Cloudflare:** a second tab on the network page shows requests, cache share, blocked threats, your tunnels with their public addresses, and the countries your visitors come from.
- **Room for the fleet:** hide the top bar with one click, a small handle brings it back.
- **Time travel:** move a slider to see how the fleet looked at any time in the last 14 days.
- **Start page:** links to all your services in one place, with search.
- **Quick search:** press Ctrl+K (Cmd+K on a Mac) to jump to any host, container or page, or to restart something.
- **Reactions:** rules such as "When Immich is not healthy for 5 minutes, restart it", with a limit per hour.
- **Expiry dates:** certificates, domains and warranties in one list, with a warning in time.
- **Logbook:** hardware, purchase date, warranty and changes for every host.
- **Update notice:** a freighter brings the news when a new version is ready.
- **Several users:** give family members an account that can only look.
- **Second factor:** each user can protect their sign-in with an authenticator app.
- **Backup in the browser:** save all settings, including credentials, in one encrypted file.
- **3D printer control:** pause, stop, speed, temperatures, fans, light and smart plugs through Printbuddy.
- **Ask questions:** with Ollama or Hermes, an assistant answers questions like "What's going on right now?".
- **Read first, act later:** starting, stopping and pausing only work if you allow them for each connection.
- **Works on phones:** the interface adapts, and you can turn 3D off completely.
- **Light on the server:** the browser renders the 3D view, the server only collects values.

## Quick start

You need a machine with Docker and Docker Compose. A Raspberry Pi with a 64-bit system is enough.

**1. Create a folder**

```bash
mkdir -p ~/homefleet && cd ~/homefleet
```

**2. Save this file there as `compose.yaml`**

```yaml
name: homefleet
services:
  homefleet:
    image: vmhomelabde/homefleet:latest
    restart: unless-stopped
    ports: ["8080:8080"]
    volumes: ["homefleet-data:/data", "homefleet-wake:/run/homefleet"]
    environment:
      TZ: Europe/Berlin
    networks: [default, docker-api]
    tmpfs: [/tmp]
    read_only: true
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]

  # Exposes only the parts of the Docker socket that Homefleet needs.
  docker-tor:
    image: vmhomelabde/homefleet:latest
    command: ["node", "src/docker-gate.ts"]
    user: "0"
    restart: unless-stopped
    environment:
      PORT: "2375"
      # ACTIONS: "1"   # only if Homefleet may start and stop containers
    volumes: ["/var/run/docker.sock:/var/run/docker.sock"]
    networks: [docker-api]
    read_only: true
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]

  # Only for Wake-on-LAN, see below. Does not start on its own.
  wake:
    profiles: [wake]
    image: vmhomelabde/homefleet:latest
    command: ["node", "src/wake-gate.ts"]
    network_mode: host
    restart: unless-stopped
    volumes: ["homefleet-wake:/run/homefleet"]
    healthcheck: { disable: true }
    read_only: true
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]

networks:
  docker-api:
    internal: true

volumes:
  homefleet-data:
  homefleet-wake:
```

**3. Start it**

```bash
docker compose up -d
```

**4. Show the setup code**

```bash
docker compose logs homefleet
```

The code is on the line starting with `First-time setup: setup code`.

**5.** Open `http://<machine IP>:8080`, enter the code and choose your password.

**6.** Go to **Admin → New connection → Docker** and connect the first host with the address `http://docker-tor:2375`. Your first ship sails in.

If port 8080 is taken, change the `ports` line, for example to `"8090:8080"`.

### Update

```bash
docker compose pull && docker compose up -d
```

Your data is kept.

**Homefleet tells you when there is something new.** A freighter sails in on the overview, and a flag next to the logo stays until you have updated. It opens the news and the command above. Homefleet never updates itself.

For this, it asks Docker Hub twice a day which version `latest` is, and sends nothing about your homelab. You can turn this off under **Admin → Display → Version**. Only administrators see the notice. Development images and images you build yourself do not check.

Every major version sails under its own name. Version 1 is the "Maiden Voyage".

## Connect services

Everything happens under **Admin → New connection**. **Test connection** checks your input before you save.

| Service | Example address | What you need |
|---|---|---|
| Docker, this machine | `http://docker-tor:2375` | nothing, the Docker gate is already running |
| Docker, other machines | `http://192.168.1.12:2375` | run the Docker gate there, see below |
| Proxmox VE | `https://192.168.1.10:8006` | API token with the PVEAuditor role on `/` |
| Beszel | `http://192.168.1.20:8090` | account with the "readonly" role and the systems shared with it |
| Patchhaven | `http://192.168.1.20:3000` | API key with the `host: get` permission |
| Uptime Kuma | `http://192.168.1.20:3001` | API key, or username and password |
| UniFi | `https://192.168.1.1` | API key from UniFi Network, usually with **Skip certificate check** |
| AdGuard Home | `http://192.168.1.21` | username and password |
| Pi-hole 6 or later | `http://192.168.1.22` | app password |
| Printbuddy | `http://192.168.1.20:8000` | API key, if login is enabled |
| Home Assistant | `http://192.168.1.20:8123` | long-lived access token from your profile, under Security |
| UPS through NUT | `nut://192.168.1.5:3493` | usually nothing, otherwise a NUT user |
| TrueNAS 25.04 or later | `https://192.168.1.40` | API key and its user name; https is required |
| Synology | `https://192.168.1.40:5001` | separate user in the administrators group, without two-factor sign-in |
| Proxmox Backup Server | `https://192.168.1.15:8007` | API token with the Audit role on `/`, for user and token |
| Traefik | `http://192.168.1.10:8080` | API turned on, user name and password if protected |
| Nginx Proxy Manager | `http://192.168.1.10:81` | separate user who may view proxy hosts and certificates |
| Cloudflare | `https://api.cloudflare.com` | custom API token with Zone: Read, Analytics: Read and Cloudflare Tunnel: Read |
| Tailscale | `https://api.tailscale.com` | OAuth client with `devices:core:read`, or an access token |
| WireGuard through wg-easy 15 or later | `http://192.168.1.10:51821` | user name and password |
| Jellyfin | `http://192.168.1.10:8096` | API key |
| Plex | `http://192.168.1.10:32400` | X-Plex-Token |
| PRTG | `https://192.168.1.30` | API key with read access |
| Zabbix 6.4 or later | `http://192.168.1.25/zabbix` | API token |
| Netdata | `http://192.168.1.11:19999` | nothing; **Belongs to host** assigns the values |
| Ollama | `http://192.168.1.12:11434` | a downloaded model |
| Hermes Agent | `http://192.168.1.12:8642` | `API_SERVER_KEY` |

- If a service runs on the same machine, enter its LAN IP, not `localhost`.
- A host needs the same name everywhere, for example `docker-01` as the name of the Docker connection, in Beszel and in Patchhaven. Only then do all values end up on the same ship.
- TrueNAS, Synology and Proxmox Backup Server appear as tank islands. Add any other NAS and other devices under **Admin → Own hosts**.

## More Docker hosts

Every additional machine only runs the small Docker gate. Create a folder there and generate a key:

```bash
mkdir -p ~/homefleet-tor && cd ~/homefleet-tor
```

```bash
echo "GATE_KEY=$(openssl rand -hex 24)" >> .env
```

Save this `compose.yaml` in the same folder:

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
      GATE_KEY: ${GATE_KEY:?Please set GATE_KEY in the .env file}
      # ACTIONS: "1"
    volumes: ["/var/run/docker.sock:/var/run/docker.sock"]
    read_only: true
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
```

```bash
docker compose up -d
```

Then enter `http://<IP>:2375` and the key from `.env` in the admin area.

## Choose what you see

Open a service or host and choose **Customize view**. You can also get there from **Admin**, in the connection.

- **Show:** turn single values and sections on or off, for example filament and queue in Printbuddy, or storage and updates of a host.
- **Printers, monitors, containers and so on:** uncheck what you do not need. It disappears from the fleet, the totals and the wall display and no longer reports problems. New ones appear on their own.
- **Period:** see the table. You can also switch it at the top of the service.

| Source | Periods | Good to know |
| --- | --- | --- |
| AdGuard Home | 6 hours, 24 hours, 7 days, 30 days, or as set in AdGuard | Reaches back only as far as AdGuard keeps its statistics. Before version 0.107.72, AdGuard does not support periods: Homefleet then works out the totals itself, and top lists cover the whole time AdGuard keeps. |
| Pi-hole | 6 hours, 24 hours, 7 days, 30 days | Everything except 24 hours comes from the long-term database and refreshes every 10 minutes (6 hours: every minute). |
| Uptime Kuma | 24 hours, 30 days, 1 year | Applies to the uptime figure. |
| Netdata | 1 minute to 6 hours | |
| Hosts | 24 hours to 14 days | Homefleet records this itself, starting with its first run. |

The selection applies to everyone who uses this Homefleet. A value you turn off is only hidden: Homefleet keeps measuring it and still warns, for example when storage runs low.

## Notifications

Under **Admin → Notifications** you add one or more channels: ntfy, Telegram, Discord, e-mail or a webhook. **Send test message** checks your input before you save.

- **What is reported:** outages, warnings, resolved problems, and finished or failed 3D prints. You choose which.
- **Quiet hours:** messages wait until the morning. Outages can still come through.
- **Weekly report:** choose the day, the time and the channel. **Preview** shows it, **Send now** sends it right away.
- **Silent:** acknowledged problems, hidden entries and hosts in maintenance.
- **If a message cannot be delivered,** Homefleet tries again for about two hours. Messages waiting for another try are lost if you restart Homefleet.

If Homefleet itself or its internet connection is down, no message can reach you. A second check from outside, for example with Uptime Kuma on another machine, covers that case.

## Dependencies, power, wake-up and backups

You find all of this under **Admin → Fleet**.

- **Dependencies:** choose what needs what, for example "Jellyfin needs nas-01". Hosts, containers, VMs and services can be used on both sides. If the cause is down, Homefleet reports only the cause and lists what else is affected. Containers already depend on their host, and a Docker host on the Proxmox node it runs on.
- **Power and cost:** assign a sensor to each host: a power sensor from Home Assistant, a smart plug from Printbuddy, a UPS that reports watts, or a fixed value. Totals per day are kept for 400 days. Until a full day is recorded, monthly values are estimated from the current draw.
- **Solar, battery and grid:** choose the sensors of your inverter, battery and meter for the [Energy view](#energy-view).
- **Backups:** Homefleet reads backup jobs and backups from Proxmox and Proxmox Backup Server. A backup counts as too old after the number of days you set. You can leave out guests that need no backup. Warnings are off by default.
- **Places on the globe:** Homefleet looks up the public addresses of Tailscale and WireGuard devices and remote Jellyfin and Plex streams in a list that is part of the image. No address leaves your server. The list knows only the country, so the marker sits in the middle of it.

### Wake-on-LAN

1. Turn on Wake-on-LAN in the BIOS and the operating system of the machine you want to wake.
2. Under **Admin → Fleet**, enter its MAC address. Check **May sleep** if being offline is normal for this host. It then reports no outage.
3. Start the wake helper. A wake-up packet has to come from your home network, which a normal container cannot reach:

```bash
docker compose --profile wake up -d
```

The helper can only send wake-up packets and takes orders only from Homefleet on the same machine. If you installed Homefleet before version 1.7.0, first copy the `wake` service and both `homefleet-wake` lines from [Quick start](#quick-start) into your `compose.yaml`.

If the machine does not wake up, enter the broadcast address of its network, for example `192.168.1.255`.

## Energy view

![Solar panels, a battery barge and power pylons feed the fleet through glowing cables, with the day's power use below](docs/energie.jpg)

The view works as soon as one host has a power sensor. Solar panels, a battery or a meter are optional and come from Home Assistant. Choose their sensors under **Admin → Fleet → Solar, battery and grid**:

- **Solar output:** one sensor, or two if you have two systems.
- **Grid:** one sensor for both directions, or separate sensors for buying and selling. If the sign is the wrong way round, check the box below the sensor.
- **Battery:** its power, and its level in percent if you have it.
- **Whole house:** only needed if you have no grid sensor.

With a grid or house sensor, the rest of your home appears as a house next to your hosts. Homefleet saves a value every five minutes and keeps it for 31 days. If a sensor stops responding, that time stays empty instead of showing wrong numbers. A solar inverter that switches off at night counts as 0 W.

"Saved" compares your costs with buying all power from the grid. It uses your price per kWh and what you get paid per kWh sold, and does not include what the system cost.

## Limits, forecast and maintenance

Open a host to find **Alert limits** and **Maintenance**.

- **Alert limits:** warn when storage, CPU or RAM passes a value. CPU and RAM only count after 10 minutes. By default, Homefleet warns when storage is 90% full. You change the defaults for all hosts under **Admin → Notifications**.
- **Forecast:** Homefleet works out from its own history when storage will be full, and warns 14 days ahead by default. It needs at least three days of history and storage that grows steadily.
- **Maintenance:** the host and everything on it stay silent for an hour up to a day, or until you end it. Barrier tape marks it at sea, on every tile and on the wall display. You can also put a single service into maintenance: open it and choose **Maintenance**.

## Logbook and expiry dates

Open a host and choose **Write in logbook** to note its hardware, purchase date, warranty, shop and every change you make. Only administrators see the logbook. It is kept if you remove the host.

**Admin → Expiry dates** lists everything that runs out:

- **On its own:** certificates from Nginx Proxy Manager and Uptime Kuma, Tailscale keys, and the warranties from your logbooks.
- **Certificates:** add any address. Homefleet reads the date of its certificate twice a day.
- **Domains:** Homefleet can ask the registry for the date. For this it contacts IANA and the registry of the domain over the internet, and only for domains you add with **Look up the date**. Some registries, such as the one for `.de`, do not publish the date, so enter it by hand.
- **Other dates:** for example contracts or licenses.

By default, Homefleet warns 14 days ahead for certificates and 30 days ahead for everything else.

## Reactions

Under **Admin → Reactions** you create rules that act without you:

| When | Then |
| --- | --- |
| A container or VM is not healthy or stopped | Start, stop or restart a container, VM or CT |
| A monitor in Uptime Kuma, a host or a service does not respond | Run a script, a scene or a button in Home Assistant |
| The power fails, if you like only below a battery level | Shut down a Proxmox node |
| | Restart the power of a PoE port on a UniFi switch |

- **Only what you allow:** the list contains only actions of connections with **Allow actions**, see [Allow actions](#allow-actions).
- **Limit:** each rule runs at most 1 to 10 times an hour, and all rules together at most 20 times. Then the rule pauses and says so.
- **Traceable:** every run appears in the event log on the **Services** page. You can also get a message.
- **Restraint:** rules do nothing during maintenance, for sleeping hosts, while data is missing, or for containers you stopped in Homefleet yourself. A power failure triggers a rule once.

**Shut down a workstation when the power fails:** create a script or button in Home Assistant that shuts it down, for example with HASS.Agent, and allow actions for the Home Assistant connection.

## Time travel

The clock button at the top right opens a slider for the last 14 days. Orange marks show outages, **Play** runs through the period. Homefleet records the state every 5 minutes and whenever an outage starts or ends, beginning with version 1.5.0. DNS logs, addresses and package lists are not recorded.

## Start page

**Start** lists the web interfaces of your connected services and the addresses from Traefik and Nginx Proxy Manager. Add your own links, or pick from containers with an open port. Press `/` to search, Enter opens the first match.

## Users

Under **Admin → Users** you add accounts:

- **Read only:** sees the fleet, services, history and the links you share. Addresses, DNS logs, container logs, the assistant and all actions are not available.
- **Administrator:** may do everything.

The main account `admin` signs in without a name. Changing or removing an account signs it out everywhere.

**Second factor:** each user turns it on for themselves, administrators under **Admin → Security**, everyone else under **Account**. Scan the QR code with an authenticator app and save the eight recovery codes. If someone loses both, an administrator can remove the second factor under **Admin → Users**. For the main account, use [`reset-password`](#help).

## Sky and sea

The sea shows how your homelab is doing:

| What you see | What it means |
| --- | --- |
| A boat carries a container to another host | A VM or container has moved, for example from `pve-01` to `pve-02` |
| Harbour behind the fleet | Patchhaven is connected. Linux and Windows each have a pier, every host has a stack, and every crate is a pending update. Orange crates are security updates. With very many updates, one crate stands for several. The harbour goes dark when Patchhaven does not answer |
| A workshop boat travels to a host | Updates are being installed there |
| Blue flag with a white centre | The host, or a VM on it, is waiting for a restart. Point at the flag to see which one, or open the host |
| Dock and scaffolding | With the harbour, security updates are pending or updates are being installed. Without it, any updates are pending. Orange lamps mark security updates, and sparks fly while updates are being installed |
| Smoke | CPU load above about 60 percent |
| A ship lies deep in the water | Its storage is filling up |
| Seagulls and dolphins | All is calm: no outage and no storm |
| Sharks bouncing off a net | Blocked DNS queries. The net belongs to the Pi-hole or AdGuard host |
| Snow, ice floes, string lights, fireworks | Winter, December and New Year's Eve. South of the equator, winter is from June to August |

Under **Admin → Display** you turn the time of day, the storm during outages, the boats, the animals, the shipyard, the harbour and the seasons on or off. Updates of a VM count towards the host it runs on if the names match. The harbour is shown on the overview, not on the wall display. Each pier has room for eight stacks, those with the most security updates first. The boats that show network traffic are off by default. Homefleet recognizes an update in progress by the falling number of pending updates. Without Home Assistant, the position of the sun is estimated from the time zone of the browser. Boats need traffic values, which come from Docker, Proxmox, Beszel and UniFi.

### Fly around the fleet

The camera button at the top right starts a flight past your hosts. Tick **Repeat until I stop it** to keep the camera flying round after round, until you press **Stop** or Esc. Your browser remembers the choice. **Record video** also saves it on your device, as MP4 or WebM depending on the browser. The video shows only the sea, without readings or menus, but the names on containers and VMs are visible. The button is hidden if your system asks for reduced motion.

## Wall display

A read-only tour of your fleet for a TV or a spare monitor: the camera visits every ship, rig and storage host with its live values, and a globe shows network and DNS filters. A new outage interrupts the tour. Problems you have acknowledged do not.

1. In **Admin, Display**, choose **Create links**. You get one link for the fleet and one for the network.
2. Open a link on the screen and choose **Full screen**. The controls appear when you move the mouse.

**Network display:** the second link (`&show=network`) stays at the globe and switches between your homelab (UniFi, AdGuard, Pi-hole), your reverse proxies with their routes, and Cloudflare with tunnels and visitors. Parts you have not connected are skipped. It shows the names of your routes and public addresses, never where they lead.

**Always show the links:** normally a link is shown only once, because Homefleet stores just a fingerprint of its key. Turn on **Always show the links here** to see both links at any time. The key is then stored encrypted, and everyone with admin access can see it.

Add `&stay=30` to a link to stay 30 seconds at each stop (5 to 600, default 15). A link needs no sign-in, so whoever has it can see host and container names, route names, load and problems. Both links share one key. It cannot change anything and cannot open the rest of Homefleet. **Create new links** replaces the old ones, **Turn links off** ends access.

**Sounds:** under **Admin → Display** you can turn on a quiet sea and a foghorn for new outages. The horn stays silent during quiet hours, and the display has its own **Mute** button. Browsers play sound only after a click on the page. For a screen without a mouse, start Chrome or Chromium with `--autoplay-policy=no-user-gesture-required`.

## Allow actions

By default, Homefleet only reads. Allow actions for each connection with **Allow actions**. In addition:

- **Docker:** enable the line `ACTIONS: "1"` for `docker-tor` and run `docker compose up -d`.
- **Proxmox:** the token needs the `VM.PowerMgmt` permission. Shutting down a whole node in a reaction also needs `Sys.PowerMgmt`.
- **Home Assistant:** reactions can then run your scripts, scenes and buttons. Nothing else is switched.
- **Printbuddy:** if sign-in is turned on there, the API key also needs permission to control printers. This also covers smart plugs that are assigned to a printer there. Turning off a plug during a print, stopping a print and heating an idle printer ask for confirmation.

Homefleet only shows updates. You install them in Patchhaven. Click the harbour to see every stack up close, and a stack to see its packages. The selected stack stands in a column of light, and the others are dimmed.

## Assistant

With **Ollama**, everything stays at home. For each question the model receives the current state: hosts, containers, outages, updates and the event log. It does not receive keys, addresses or container logs, unless you turn on the search for causes, and it cannot trigger any actions. Answers are in English, like the interface. Ask for another language in your question if you want one.

**Hermes** is an agent with its own tools, including a terminal depending on its configuration. You limit what it may do in Hermes itself.

### Search for causes

Off by default. Turn it on at the bottom of the **Assistant** page, and every problem gets a **Find cause** button. The model then also receives the log of the affected container, the events before the problem and your logbook of the host.

- **Stays at home:** only Ollama at a private address is used, and never one of its cloud models. Hermes gets this data only if you allow it separately.
- **Logs can contain secrets:** Homefleet removes passwords and keys it recognizes, but cannot find all of them.
- **Answers only:** the model suggests, you decide. It cannot switch anything.

## Security

- **Do not expose Homefleet to the internet.** Use a VPN instead.
- **Reverse proxy with HTTPS:** set `HTTPS: "1"` and `TRUST_PROXY: "1"` under `environment` of the `homefleet` service. Use `TRUST_PROXY` only if Homefleet can be reached exclusively through the proxy.
- **Docker gate:** it only lets through the container list, resource usage, logs and system info. Nobody can use it to create containers, run commands or read environment variables. The key is sent unencrypted, so use the gate only inside your own network or over a VPN.
- **Credentials:** they are stored encrypted on the server and never sent back to the browser.

## Back up your data

**Settings only:** under **Admin → Security**, **Back up settings** saves connections with their credentials, hosts, users, notifications, reactions, logbooks and all other settings in one file. It is always encrypted with a password you choose, and nobody can open it without that password. **Restore settings** first shows what is inside. The password and second factor of the main account are not part of a restore.

**Everything, including history:** all data lives in the `homefleet-data` volume. It also contains `secret.key`, which encrypts the credentials, so treat the backup like a password.

```bash
docker compose stop homefleet
```

```bash
docker run --rm -v homefleet_homefleet-data:/data -v "$PWD":/backup alpine tar czf /backup/homefleet-backup.tgz -C /data .
```

```bash
docker compose start homefleet
```

## Help

<details>
<summary><b>The browser stutters</b></summary>

Usually hardware acceleration is turned off. **Admin → Display** shows which graphics chip the browser uses and whether it keeps up. You can also choose the graphics level there, down to **No 3D**. If it says SwiftShader, llvmpipe or "Basic Render", the CPU is doing the work instead of the graphics card: turn on hardware acceleration in your browser settings.

</details>

<details>
<summary><b>Forgot your password</b></summary>

```bash
docker compose exec homefleet node src/main.ts reset-password
```

```bash
docker compose restart homefleet
```

The log then shows a new setup code. Your connections are kept. This also removes the second factor of the main account.

</details>

<details>
<summary><b>Limits of this version</b></summary>

- The 3D scene shows the first 20 hosts with 60 containers each. All others are listed under **Services**.
- Places on the globe are accurate to the country, not the city.
- Host history: 14 days, one value per minute.

</details>

## Data sources

- Countries of IP addresses: [ip-location-db](https://github.com/sapics/ip-location-db), based on the statistics of the regional registries published by the [Number Resource Organization](https://www.nro.net), CC BY 4.0.
- Country positions: [Natural Earth](https://www.naturalearthdata.com), public domain.

## Development

The server is TypeScript, run directly by Node 22.18 or later, with no runtime dependencies. The interface in `web/` is JavaScript with three.js.

```bash
npm install && npm run check && npm test
```

A new service is an object of type `Plugin` (`src/types.ts`) with a `poll` function, registered in `src/plugins/index.ts`. The admin form is generated from it. For its own tile and station, add one entry each in `web/app.js` (`SV`) and `web/stations.js`, and one in `src/views.ts` (`PARTS`) for **Customize view**.

Build and run from source:

```bash
docker compose up -d --build
```

<details>
<summary><b>Publish a new version</b></summary>

All work goes to the `dev` branch first. Every push there runs the tests and builds the image without uploading it.

1. On `dev`, raise the version in `package.json` and write up to five short sentences about what is new into `NOTES` in `src/release.ts`. A new major version also needs a name in `NAMES`, otherwise the tests fail.
2. To try it out first, run **Actions → Docker-Image → Run workflow** on `dev`. This uploads only `vmhomelabde/homefleet:dev`.
3. Merge `dev` into `main` and run the same workflow on `main`, or push a matching tag such as `v1.14.0`. This uploads the version and `latest`.

</details>
