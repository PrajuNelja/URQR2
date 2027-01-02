package com.nelja.urqr.common.access;

import java.util.Set;

/** Public cross-module contract for subscription-based outlet and chair capacity. */
public interface SaasCapacityGuard {

    /** Checks whether a property group can add another hotel outlet. */
    void assertCanLinkHotel(String hotelGroupId);

    /** Checks chair capacity before inserting {@code count} active chairs. */
    void assertCanAddChairs(String hotelId, int count);

    /** Checks capacity before an inactive chair is activated. */
    void assertCanActivateChair(String hotelId);

    /** Checks active Manager or non-Manager staff capacity before an account is activated. */
    void assertCanAddStaff(String hotelId, String roleName, int count);

    /** Checks active kitchen station capacity before a station is created or enabled. */
    void assertCanAddKitchenStations(String hotelId, int count);

    /** Blocks new assignments or orders routed to a station outside a manually approved plan selection. */
    default void assertCanUseKitchenStation(String hotelId, String stationCode) { }

    /** Returns the requested station codes that are included in the hotel's active plan. */
    default Set<String> includedKitchenStationCodes(String hotelId, Set<String> stationCodes) {
        return stationCodes;
    }

    /** Blocks new chair sessions after grace or on soft-locked chairs, preserving open sessions. */
    void assertCanStartChairOrder(String hotelId, String chairCode);
}
