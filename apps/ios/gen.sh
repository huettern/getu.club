#!/bin/bash
# Base bundle id from GETU_BUNDLE_ID (the internal repo sets the store id), neutral default.
# Version as in apps/android/app/build.gradle.kts: 0.1.<commit count>, build number = minutes since 2026-01-01 UTC.
set -euo pipefail
cd "$(dirname "$0")"
printf 'MARKETING_VERSION = 0.1.%s\nCURRENT_PROJECT_VERSION = %s\nGETU_BUNDLE_ID = %s\n' "$(git rev-list --count HEAD)" "$(( ($(date +%s) - 1767225600) / 60 ))" "${GETU_BUNDLE_ID:-club.getu.app}" > Version.xcconfig
xcodegen --quiet
# xcodegen wipes the generated project, so the committed pins go back where Xcode reads them.
mkdir -p GeTu.xcodeproj/project.xcworkspace/xcshareddata/swiftpm
cp Package.resolved GeTu.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved
