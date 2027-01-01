# Arbeitsweise

- Alles kommt zuerst auf den Branch `dev` und wird dort getestet (`npm run check && npm test`, dazu läuft `.github/workflows/test.yml`). `main` bekommt nur fertige Versionen per Fast-Forward von `dev`.
- Images erst nach ausdrücklicher Freigabe hochladen: `docker.yml` auf `dev` lädt nur `:dev` hoch, auf `main` die Version und `:latest`.
- Zu jeder Version gehören die Neuerungen in `NOTES` in `src/release.ts`. Jede neue Hauptversion braucht dort einen Namen rund um Flotte, Meer, Häfen und Fracht.
- Oberfläche auf Englisch, Kommentare im Code auf Deutsch.
- Website und Demo liegen in `homefleet_website`. Auch dort zuerst `dev`, ein Push auf `main` geht sofort live.
