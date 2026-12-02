# syntax=docker/dockerfile:1
# The web client: static files served by nginx, which also passes /api on to the backend.
# Build:  docker build -f deployment/frontend/Dockerfile -t wtm-web .   (from the root of the repository)

FROM node:20-alpine AS build
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ .
RUN npm run build

FROM nginx:1.31-alpine
# Files in /etc/nginx/templates are filled in with the environment variables below when the container starts.
COPY deployment/frontend/nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=build /web/dist /usr/share/nginx/html
ENV BACKEND_URL=http://backend:8080
EXPOSE 80
