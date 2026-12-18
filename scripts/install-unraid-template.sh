#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
TEMPLATE_FILE="${REPO_ROOT}/unraid/homelobby.xml"
REMOTE_DEST="/boot/config/plugins/dockerMan/templates-user/my-homelobby.xml"

DRY_RUN=false
TARGET="${UNRAID_HOST:-root@tower}"
TARGET_SET=false

usage() {
  cat <<EOF
Usage: $(basename "$0") [--dry-run] [user@host]

Copies unraid/homelobby.xml to an Unraid server's dockerMan templates-user directory.

Arguments:
  user@host    SSH target (defaults to \$UNRAID_HOST or root@tower)

Options:
  --dry-run    Validate the XML and print the scp command without executing it
  -h, --help   Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run)
      DRY_RUN=true
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    -*)
      echo "Error: Unknown option '$1'" >&2
      usage >&2
      exit 1
      ;;
    *)
      if [[ "${TARGET_SET}" == true ]]; then
        echo "Error: Unexpected argument '$1'" >&2
        usage >&2
        exit 1
      fi
      TARGET="$1"
      TARGET_SET=true
      shift
      ;;
  esac
done

if [[ ! -f "${TEMPLATE_FILE}" ]]; then
  echo "Error: Template file not found at ${TEMPLATE_FILE}" >&2
  exit 1
fi

if command -v python3 >/dev/null 2>&1; then
  python3 -c "import xml.etree.ElementTree as ET, sys; ET.parse(sys.argv[1])" "${TEMPLATE_FILE}"
  echo "XML validation passed: ${TEMPLATE_FILE}"
fi

if [[ "${DRY_RUN}" == true ]]; then
  echo "[dry-run] scp \"${TEMPLATE_FILE}\" \"${TARGET}:${REMOTE_DEST}\""
  exit 0
fi

scp "${TEMPLATE_FILE}" "${TARGET}:${REMOTE_DEST}"

echo ""
echo "Installed Unraid template to ${TARGET}:${REMOTE_DEST}"
echo "Next steps:"
echo "  1. Open the Unraid WebUI -> Docker -> Add Container"
echo "  2. Select 'homelobby' from the Template dropdown"
echo "  3. Set APP_ORIGIN, SESSION_SECRET, PLEX_SERVER_URL, and PLEX_SERVER_TOKEN"
echo "  4. Click Apply"
