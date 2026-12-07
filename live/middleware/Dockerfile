FROM python:3.12-slim
WORKDIR /app
RUN groupadd -g 65532 middleware && useradd -u 65532 -g 65532 -d /home/middleware -m middleware
COPY *.py /app/
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
USER middleware
EXPOSE 4217
CMD ["python", "-B", "unified_server.py"]
