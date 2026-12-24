FROM public.ecr.aws/lambda/python:3.14@sha256:ac9733382b5be786342d4b61733b9ffac44c1d8868158137052ac542b20437f7

RUN dnf install -y bind-utils && dnf clean all

COPY servers.txt names.txt handler.py api.py zone_check.py name_check.py certificates.py ${LAMBDA_TASK_ROOT}/

CMD ["handler.handler"]
