package com.nelja.urqr.common.access;

/** Public audit writing API for modules that must not depend on auth internals. */
public interface AuditWriter {

    void record(String hotelId, String actorId, String action, String entity, String entityId,
            String oldValue, String newValue);

    void recordSystem(String hotelId, String action, String entity, String entityId, String value);
}
