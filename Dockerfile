FROM python:3.14-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
# the image only builds if the tests pass
RUN python -m unittest discover -s tests && rm -rf tests __pycache__
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 RAIDBOT_CONFIG=/config RAIDBOT_DATA=/data
USER 1000:1000
CMD ["python", "bot.py"]
