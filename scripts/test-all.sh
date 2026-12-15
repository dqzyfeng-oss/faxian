#!/usr/bin/env bash
# 全量本地测试：每条用例都用独立的临时数据目录，跑完自动清理，互不污染。
# 用法：bash scripts/test-all.sh
set -u
cd "$(dirname "$0")/.."
FAIL=0

run_unit() {   # 纯模块测试，不需要起服务
  echo "── $1 ──"
  node "$1" > /tmp/_t.log 2>&1
  local rc=$?
  tail -2 /tmp/_t.log | sed 's/^/   /'
  [ $rc -ne 0 ] && { FAIL=1; echo "   ✗ 失败，详见 /tmp/_t.log"; cat /tmp/_t.log | grep '❌' | head -5; }
}

run_http() {   # 需要起服务：$1=端口 $2=测试文件 $3=额外环境变量
  local port=$1 file=$2 extra=${3:-}
  echo "── $file ──"
  local d; d=$(mktemp -d)
  env PORT=$port DATA_DIR=$d MOCKPAY_FILE=$d/mockpay.json $extra node server.js > /tmp/_srv.log 2>&1 &
  local pid=$!
  sleep 3
  node "$file" > /tmp/_t.log 2>&1
  local rc=$?
  tail -2 /tmp/_t.log | sed 's/^/   /'
  [ $rc -ne 0 ] && { FAIL=1; echo "   ✗ 失败"; grep '❌' /tmp/_t.log | head -5; }
  kill $pid 2>/dev/null
  lsof -ti:$port 2>/dev/null | xargs -r kill 2>/dev/null
  rm -rf "$d"
}

run_unit test/billing.test.js
run_unit test/payments.test.js
run_http 3993 test/security.test.js
run_http 3999 test/flow.test.js
run_http 3999 test/sprint2.test.js
run_http 3991 test/pay_flow.test.js "PAY_REQUIRED=1"

echo
if [ $FAIL -eq 0 ]; then echo "✅ 全部测试通过"; else echo "❌ 有测试失败"; fi
exit $FAIL
