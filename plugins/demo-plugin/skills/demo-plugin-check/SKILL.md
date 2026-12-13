---
name: demo-plugin-check
description: Run the Day 17 demo plugin smoke test (演示插件自检).
---
# Demo plugin check

1. Call search_tools with the exact query "mcp_demo-plugin_echo".
2. In the next model round, call the discovered echo tool with text "day17-ok".
3. Report success only if the actual tool result contains "demo-plugin: day17-ok".
4. If discovery or execution fails, report the failure instead of inventing a result.
