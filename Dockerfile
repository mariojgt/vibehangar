# The output is the same for every platform, so build it once on the native one.
FROM --platform=$BUILDPLATFORM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build
WORKDIR /app
COPY package.json package-lock.json ./
# No package may run a program of its own while it is installed.
RUN npm ci --ignore-scripts --no-fund --no-audit
COPY . .
RUN npm run build && mkdir /data

# The server uses only Node's own modules, so the final image has no node_modules. Nothing runs in this part, so that it
# can be made for other processors without an emulator.
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33
ENV NODE_ENV=production HOST=0.0.0.0 PORT=7420 DATA_DIR=/data
WORKDIR /app
COPY --from=build --chown=node:node /data /data
COPY package.json ./
COPY server ./server
COPY shared ./shared
COPY --from=build /app/dist ./dist
USER node
VOLUME /data
EXPOSE 7420
HEALTHCHECK --interval=30s --timeout=4s --start-period=5s CMD wget -qO- http://127.0.0.1:7420/api/health || exit 1
CMD ["node", "server/index.ts"]
