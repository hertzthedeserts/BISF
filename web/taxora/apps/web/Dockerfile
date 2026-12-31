FROM node:20-alpine AS base
WORKDIR /app
COPY apps/web/package.json ./package.json
RUN npm install --omit=dev
COPY apps/web .
# Next.js bakes these in at build time: the browser's API URL, and the
# server-side rewrite target.
ARG NEXT_PUBLIC_API_URL
ARG API_URL
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL API_URL=$API_URL
RUN npm run build
EXPOSE 3000
CMD ["npm", "start"]
