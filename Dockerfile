FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PLAYWRIGHT_BROWSERS_PATH=/opt/playwright
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && playwright install --with-deps chromium --only-shell
RUN useradd --create-home appuser
COPY instagram.py bot.py ./
USER appuser
EXPOSE 10000
CMD ["sh", "-c", "exec gunicorn --workers 1 --threads 4 --timeout 45 --bind 0.0.0.0:${PORT:-10000} bot:app"]
