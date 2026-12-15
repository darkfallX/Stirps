# Stirps API server. No npm dependencies at runtime: Node built-ins only
# (node:http, node:sqlite, node:crypto) and TypeScript run directly by Node 22.
# Configure with environment variables (see ../.env.example); secrets such as
# CG_PRO_KEY and SEEKER_PASS_SIGNER_SECRET belong in the host's secret store.
FROM node:22-slim
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY scripts ./scripts
ENV NODE_ENV=production
EXPOSE 8787
CMD ["node", "--disable-warning=ExperimentalWarning", "src/index.ts"]
