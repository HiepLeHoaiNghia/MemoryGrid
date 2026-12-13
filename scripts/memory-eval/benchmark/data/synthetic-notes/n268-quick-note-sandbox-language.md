# Quick note: sandbox language

Quick heads-up from today's chat: the sandbox is written in Kotlin, so anyone touching its internals should set up the Kotlin toolchain locally before opening a PR. Priya mentioned this during standup earlier this week because a few of us were hunting for Java sources that don't exist. She also said the original authors picked Kotlin mostly for its null-safety and cleaner coroutine support. Ping her if the build setup gives you trouble.
