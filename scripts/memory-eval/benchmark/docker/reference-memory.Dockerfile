# The MCP reference memory server (knowledge graph). Version pinned below.
FROM node:22-bookworm-slim
RUN npm install -g @modelcontextprotocol/server-memory@2025.9.25 && npm ls -g --depth=0
