# Der leere Datenordner entsteht auf dem Baurechner, so braucht der Bau für arm64 keine Emulation.
FROM --platform=$BUILDPLATFORM node:24-alpine AS prep
RUN mkdir -p /data /homefleet

FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY web ./web
COPY --from=prep --chown=node:node /data /data
COPY --from=prep --chown=node:node /homefleet /run/homefleet
USER node
ENV NODE_ENV=production DATA_DIR=/data PORT=8080
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "src/main.ts"]
