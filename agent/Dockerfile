# pgaas-agent: gets an app's database from PGaas and writes its credentials to a Secret (see agent/README.md).
#   docker build -t pgaas-agent:0.12.0 agent/      (or: make agent-image)
FROM python:3.14-alpine
WORKDIR /agent
COPY agent.py .
USER 10001:10001
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
EXPOSE 8080
ENTRYPOINT ["python", "-I", "agent.py"]
