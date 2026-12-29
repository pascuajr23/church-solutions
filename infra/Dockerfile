FROM node:24-alpine AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/api-contract/package.json packages/api-contract/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile
COPY packages packages
COPY apps apps
RUN pnpm build && pnpm --filter @church/api deploy --prod --legacy /out

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production WEB_DIR=/app/web EXPORT_DIR=/exports
RUN mkdir /exports && chown node:node /exports
COPY --from=build /out/package.json ./
COPY --from=build /out/node_modules node_modules
COPY --from=build /app/apps/api/dist/src dist/src
COPY --from=build /app/apps/api/migrations migrations
COPY --from=build /app/apps/web/dist web
USER node
EXPOSE 3000
CMD ["node", "dist/src/main.js"]
