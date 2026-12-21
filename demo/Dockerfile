FROM node:24-alpine
WORKDIR /app
COPY --chown=node:node server.mjs semi.mjs packets.mjs share.js ./
ENV DEMO_BIND=0.0.0.0 PORT=19500
RUN mkdir -p /data && chown node:node /data
ENV PACKET_DB=/data/packets.sqlite
USER node
EXPOSE 19500
CMD ["node", "server.mjs"]
