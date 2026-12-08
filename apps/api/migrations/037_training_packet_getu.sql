-- While v1 is served only GeTu trainings may reach a client; the v1 contract step drops it.
ALTER TABLE training ADD CONSTRAINT training_packet_v1 CHECK (packet = 'getu');
