-- iOS devices register APNs tokens next to Android's FCM tokens.
ALTER TABLE push_device DROP CONSTRAINT push_device_platform_check;
ALTER TABLE push_device ADD CONSTRAINT push_device_platform_check CHECK (platform IN ('android', 'ios'));
