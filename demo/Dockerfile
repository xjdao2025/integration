FROM node:22-alpine
WORKDIR /app
COPY --chown=node:node server.mjs semi.mjs ./
ENV DEMO_BIND=0.0.0.0 PORT=19500
USER node
EXPOSE 19500
CMD ["node", "server.mjs"]
