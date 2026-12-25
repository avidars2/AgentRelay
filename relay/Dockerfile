# The relay as a container. Nobody has built or run this file yet.
# The context is the repository, because the build takes in the page and one shared file:
#   docker build -f relay/Dockerfile -t agentrelay-relay .
# Dockerfile.dockerignore lets only the paths below into the build. Only BuildKit reads it.

FROM node:24.19.0-slim AS build
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY dashboard/package.json dashboard/package-lock.json dashboard/
RUN npm ci --prefix dashboard --ignore-scripts
COPY dashboard/index.html dashboard/tsconfig.json dashboard/vite.config.ts dashboard/
COPY dashboard/src dashboard/src
COPY relay/package.json relay/tsconfig.json relay/
COPY relay/src relay/src
RUN cd dashboard && node node_modules/vite/bin/vite.js build
RUN node node_modules/typescript/lib/tsc.js -p relay

FROM node:24.19.0-slim
WORKDIR /app
COPY relay/package.json relay/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY --from=build /build/relay/dist dist
COPY --from=build /build/dashboard/dist page
# The files belong to root, so the program cannot change them.
USER node
# Settings of this image. Name, rooms and PORT are given at the start.
ENV NODE_ENV=production AGENTRELAY_RELAY_PAGE=/app/page AGENTRELAY_RELAY_HOST=0.0.0.0
CMD ["node", "dist/relay/src/main.js"]
