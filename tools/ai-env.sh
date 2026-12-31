# 手元のAIが、プッシュとPRをAI用アカウントで行うための設定。人は使わない。
# 使い方: . tools/ai-env.sh && git push origin ブランチ名
# このシェルの中だけで効き、人の gh と git のログインは変えない。
GH_TOKEN="$(gh auth token --hostname github.com --user JTsuda-ai)" && [ -n "$GH_TOKEN" ] || { echo 'JTsuda-ai で gh にログインしていない' >&2; return 1; }
export GH_TOKEN
export GIT_AUTHOR_NAME=JTsuda-ai GIT_AUTHOR_EMAIL=375632167+JTsuda-ai@users.noreply.github.com
export GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME" GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"
export GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never
# 空の helper は、保存してある人のログインを使わせないため。
export GIT_CONFIG_COUNT=3
export GIT_CONFIG_KEY_0=credential.helper GIT_CONFIG_VALUE_0=
export GIT_CONFIG_KEY_1=credential.helper GIT_CONFIG_VALUE_1='!gh auth git-credential'
export GIT_CONFIG_KEY_2=credential.https://github.com.username GIT_CONFIG_VALUE_2=JTsuda-ai
