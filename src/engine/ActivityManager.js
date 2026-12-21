export class ActivityManager {
  constructor({ contentRegistry }) {
    this.contentRegistry = contentRegistry;
  }

  getLocations() {
    return this.contentRegistry.getCollection("locations");
  }

  getDefinitions() {
    return this.contentRegistry.getCollection("activities");
  }

  getMainActivityById(activityId) {
    return this.getDefinitions().mainActivities.find(
      (activity) => activity.id === activityId,
    );
  }

  getSubActivityById(subActivityId) {
    return this.getDefinitions().subActivities.find(
      (subActivity) => subActivity.id === subActivityId,
    );
  }

  getActivityOptions(state, time) {
    const definitions = this.getDefinitions();
    const locations = this.getLocations();
    const locationsById = new Map(
      locations.map((location) => [location.id, location]),
    );
    const locationIds = new Set(locationsById.keys());
    return definitions.mainActivities
      .map((activity) => {
        const location = locationsById.get(activity.locationId);
        const validation = this.validateMainActivity(
          activity.id,
          state,
          time,
          activity,
          locationIds,
        );

        return {
          activity,
          locationName:
            location?.name ??
            (activity.type === "pass_time"
              ? "No location"
              : activity.locationId
                ? "Unknown Location"
                : "No specific location"),
          isCurrentLocation:
            !activity.locationId || state.location === activity.locationId,
          available: validation.success,
          reason: validation.message,
        };
      })
      .filter((option) => option.available);
  }

  validateMainActivity(
    activityId,
    state,
    time,
    activity = this.getMainActivityById(activityId),
    locationIds = new Set(this.getLocations().map((location) => location.id)),
  ) {
    if (!activity) {
      return { success: false, message: "This activity is unavailable." };
    }
    if (!state.player) {
      return { success: false, message: "Create a character first." };
    }
    if (state.activity?.mainActivityId) {
      return {
        success: false,
        message: "A main activity has already been selected this period.",
      };
    }
    const requirements = this.checkRequirements(
      activity.requirements ?? {},
      state,
    );
    if (!requirements.success) {
      return requirements;
    }

    if (!this.isAvailableBySchedule(activity.availability, time)) {
      return {
        success: false,
        message: "This activity is not available at this time.",
      };
    }

    if (activity.type === "pass_time") {
      return {
        success: true,
        activity,
        message: "",
      };
    }

    if (
      activity.locationId !== null &&
      !locationIds.has(activity.locationId)
    ) {
      return {
        success: false,
        message: "The activity's destination is unavailable.",
      };
    }
    return {
      success: true,
      activity,
      message: "",
    };
  }

  getSubActivityOptions(state, time) {
    const definitions = this.getDefinitions();
    const selectedId = state.activity?.mainActivityId;
    const activity = definitions.mainActivities.find(
      (entry) => entry.id === selectedId,
    );

    if (!activity || state.activity?.isFinished) {
      return [];
    }

    const options = activity.subActivityIds
      .map((subActivityId) => {
        const subActivity = definitions.subActivities.find(
          (entry) => entry.id === subActivityId,
        );

        if (!subActivity) {
          throw new Error(
            `Activity "${activity.id}" references unknown sub-activity "${subActivityId}".`,
          );
        }

        const validation = this.validateSubActivity(
          activity,
          subActivity,
          state,
          time,
        );

        return validation.success
          ? { subActivity, available: true, reason: "" }
          : null;
      })
      .filter(Boolean);

    // Pass Time is always available as a system action.
    options.push({
      subActivity: {
        id: "sub_activity_pass_time",
        name: "Pass Time",
        description: "Let the rest of this period go by.",
        durationMinutes: 0,
        moneyCost: 0,
        moneyReward: 0,
      },
      available: true,
      reason: "",
    });

    return options;
  }

  isAvailableBySchedule(availability, time) {
    if (!availability) {
      return true;
    }

    const matches = (allowedValues, currentValue) =>
      !allowedValues ||
      allowedValues.includes("*") ||
      allowedValues.includes(currentValue);

    return (
      matches(availability.days, time.weekdayName) &&
      matches(availability.periods, time.periodName)
    );
  }

  validateSubActivity(activity, subActivity, state, time) {
    if (!state.player) {
      return { success: false, message: "Create a character first." };
    }
    if (state.activity?.mainActivityId !== activity.id) {
      return {
        success: false,
        message: "Select this main activity before choosing an action.",
      };
    }
    if (state.activity.isFinished) {
      return {
        success: false,
        message: "This activity is finished for the current period.",
      };
    }
    if (activity.locationId && state.location !== activity.locationId) {
      return {
        success: false,
        message: "You must be at the activity location first.",
      };
    }
    if (!this.isAvailableBySchedule(subActivity.availability, time)) {
      return {
        success: false,
        message: "This action is not available at this time.",
      };
    }
    const durationMinutes = subActivity.durationMinutes ?? 0;
    if (durationMinutes > time.minutesRemaining) {
      return {
        success: false,
        message: `Not enough time. This action needs ${durationMinutes} minutes.`,
      };
    }

    const requirements = this.checkRequirements(
      subActivity.requirements ?? {},
      state,
    );
    if (!requirements.success) {
      return requirements;
    }

    const effects = this.getEffects(subActivity);
    const moneyChange = effects.reduce(
      (total, effect) =>
        effect.type === "money" ? total + effect.value : total,
      0,
    );
    if (state.money + moneyChange < 0) {
      return {
        success: false,
        message: `Not enough money. This action costs ${Math.abs(moneyChange)}.`,
      };
    }

    return {
      success: true,
      message: "",
      effects,
    };
  }

  checkRequirements(requirements, state) {
    if (
      Number.isFinite(requirements.minimumMoney) &&
      state.money < requirements.minimumMoney
    ) {
      return {
        success: false,
        message: `At least ${requirements.minimumMoney} money is required.`,
      };
    }

    for (const flag of requirements.requiredFlags ?? []) {
      if (!state.storyFlags[flag]) {
        return {
          success: false,
          message: `Required story condition is missing: ${flag}.`,
        };
      }
    }
    for (const itemId of requirements.requiredItems ?? []) {
      if (!(state.inventory[itemId] > 0)) {
        return {
          success: false,
          message: `Required item is missing: ${itemId}.`,
        };
      }
    }

    return { success: true, message: "" };
  }

  getEffects(subActivity) {
    const effects = (subActivity.effects ?? []).map((effect) => ({
      ...effect,
    }));

    if (subActivity.moneyCost > 0) {
      effects.push({
        type: "money",
        target: "money",
        value: -subActivity.moneyCost,
      });
    }
    if (subActivity.moneyReward > 0) {
      effects.push({
        type: "money",
        target: "money",
        value: subActivity.moneyReward,
      });
    }

    return effects;
  }

  prepareSubActivity(subActivityId, state, time) {
    const definitions = this.getDefinitions();
    const activity = definitions.mainActivities.find(
      (entry) => entry.id === state.activity?.mainActivityId,
    );
    if (subActivityId === "sub_activity_pass_time") {
      if (!activity || state.activity?.isFinished) {
        return {
          success: false,
          message: "There is no active activity.",
        };
      }

      return {
        success: true,
        subActivity: {
          id: "sub_activity_pass_time",
          name: "Pass Time",
          durationMinutes: 0,
        },
        durationMinutes: 0,
        sceneId: null,
        effects: [],
        message: "You passed time.",
        isPassTime: true,
      };
    }
    if (!activity || !activity.subActivityIds.includes(subActivityId)) {
      return {
        success: false,
        message: "This action is not part of the selected activity.",
      };
    }

    const subActivity = definitions.subActivities.find(
      (entry) => entry.id === subActivityId,
    );
    if (!subActivity) {
      return {
        success: false,
        message: "This action is unavailable.",
      };
    }

    const validation = this.validateSubActivity(
      activity,
      subActivity,
      state,
      time,
    );
    if (!validation.success) {
      return validation;
    }

    return {
      success: true,
      subActivity,
      durationMinutes: subActivity.durationMinutes ?? 0,
      sceneId: subActivity.sceneId ?? null,
      effects: validation.effects,
      message: `${subActivity.name} completed.`,
    };
  }
}
