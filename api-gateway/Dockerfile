FROM node:26-alpine AS build

WORKDIR /usr/share/api-gateway

COPY package.json package-lock.json ./

RUN npm ci

COPY tsconfig.json tsconfig.build.json nest-cli.json .swcrc ./
COPY src ./src

RUN npm run build && npm prune --omit=dev

FROM node:26-alpine

WORKDIR /usr/share/api-gateway

COPY --from=build /usr/share/api-gateway/package.json ./
COPY --from=build /usr/share/api-gateway/node_modules ./node_modules
COPY --from=build /usr/share/api-gateway/dist ./dist

ENV NODE_ENV=production

# The service.version of its traces: the deploy workflow builds the image with the commit it deploys. After the
# files, so that a new commit rebuilds no other layer.
ARG SERVICE_VERSION=
ENV SERVICE_VERSION=${SERVICE_VERSION}

EXPOSE 3000

USER node

CMD ["node", "dist/main.js"]
