# The lab connector: lets Claude on other computers read and write notes with a lab key (no SSH, no server access).
FROM python:3.13-alpine
RUN apk add --no-cache git
COPY server.py /app/server.py
USER 1000:1000
CMD ["python", "-I", "-u", "/app/server.py"]
