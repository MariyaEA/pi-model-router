#!/bin/bash
mkdir -p /logs/verifier

if [ "$(cat /app/answer.txt 2>/dev/null)" = "hello" ]; then
    echo 1 > /logs/verifier/reward.txt
else
    echo 0 > /logs/verifier/reward.txt
fi
