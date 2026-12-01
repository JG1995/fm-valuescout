namespace FmDataBridge.Protocol;

/// <summary>
/// The outcome of one shortlist request: what FM made and what the list holds afterwards. It
/// carries no player identity or memory detail.
/// </summary>
public sealed class ShortlistResult
{
    /// <summary>FM holds exactly the found players on a new player shortlist.</summary>
    public const string Created = "created";

    /// <summary>
    /// FM made a staff shortlist, as it does when its staff shortlists were shown last. No player
    /// was added.
    /// </summary>
    public const string StaffShortlist = "staff-shortlist";

    /// <summary>FM's lists already hold every name the bridge tried. No player was added to a new list.</summary>
    public const string NameTaken = "name-taken";

    /// <summary>FM made the list, and it holds other players than the ones sent.</summary>
    public const string NotConfirmed = "not-confirmed";

    /// <summary>No requested player is in the live scan, so nothing was sent to FM.</summary>
    public const string NoPlayers = "no-players";

    /// <summary>One of the constants above.</summary>
    public string Outcome { get; init; } = "";

    /// <summary>The list's name in FM, which adds " (2)" to a name it already has. Null when FM made no player shortlist.</summary>
    public string? Name { get; init; }

    /// <summary>Requested players the live scan does not have.</summary>
    public int NotFound { get; init; }

    /// <summary>Requested players FM holds on the list afterwards.</summary>
    public int OnList { get; init; }

    /// <summary>
    /// Whether a list the request made by mistake is still in FM: the staff shortlist, or the
    /// empty player shortlist left after every name was taken.
    /// </summary>
    public bool StrayListLeft { get; init; }
}
