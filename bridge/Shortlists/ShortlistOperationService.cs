using FmDataBridge.Layouts;
using FmDataBridge.Memory;
using FmDataBridge.Mutations;
using FmDataBridge.Protocol;

namespace FmDataBridge.Shortlists;

internal enum ShortlistFailure
{
    None,
    InvalidRequest,
    UnsupportedGameBuild,
    NoLiveScan,
    SourceRequestMismatch,
    ClubNotFound,
    ManagerNotFound,
    ShortlistsUnavailable,
    DispatchFailed,
}

/// <summary>The outcome of one shortlist request.</summary>
internal readonly record struct ShortlistExecutionResult(
    bool Succeeded,
    ShortlistFailure Failure,
    ShortlistResult? Result,
    string? Detail = null);

/// <summary>
/// The staff shortlists FM lists for a read that names no screen, and the selected one with its
/// count text, such as "0 staff".
/// </summary>
internal sealed record StaffShortlists(IReadOnlyList<string> Names, string? Selected, string? SelectedCount);

/// <summary>
/// FM's shortlist events and reads, one call each. The plugin's implementation runs each call on
/// the game's main thread and returns once FM has had time to act on it.
/// </summary>
internal interface IShortlistDispatcher
{
    bool ShortlistsAvailable { get; }

    /// <summary>Reads the manager's shortlists with no screen context, which answers for staff.</summary>
    bool TryReadStaffShortlists(int humanManagerIndex, out StaffShortlists lists, out string? error);

    /// <summary>Creates a shortlist of the kind FM's shortlist screens showed last, and selects it.</summary>
    bool TryCreateShortlist(int humanManagerIndex, string name, out string? error);

    /// <summary>
    /// Adds players to the player shortlist with this name. FM puts them on its default shortlist
    /// when no player shortlist has the name.
    /// </summary>
    bool TryAddPlayers(int humanManagerIndex, string listName, IReadOnlyList<int> personIndexes, out string? error);

    /// <summary>
    /// Reads the database indexes of the people on the selected player shortlist. FM's Shortlist
    /// screen asks for them with the manager's team; without it FM answers with stale contents.
    /// </summary>
    bool TryReadSelectedPlayerShortlist(int humanManagerIndex, int teamIndex, out IReadOnlyList<int> personIndexes, out string? error);

    /// <summary>Deletes the selected shortlist of the kind FM's shortlist screens showed last.</summary>
    bool TryDeleteSelectedShortlist(int humanManagerIndex, out string? error);
}

/// <summary>
/// Creates a player shortlist in FM through FM's own events and puts the requested players on it,
/// then confirms the list from what FM holds. It writes no game memory itself. See the FM27
/// shortlist actions note in the wiki for what each step relies on.
/// </summary>
internal sealed class ShortlistOperationService
{
    // FM adds " (2)", " (3)" and so on to a name it already has.
    private const int MaxNameAttempts = 9;

    private readonly LayoutRegistry _layouts;
    private readonly PlayerMutationIndex _index;
    private readonly IShortlistDispatcher _dispatcher;

    public ShortlistOperationService(LayoutRegistry layouts, PlayerMutationIndex index, IShortlistDispatcher dispatcher)
    {
        _layouts = layouts ?? throw new ArgumentNullException(nameof(layouts));
        _index = index ?? throw new ArgumentNullException(nameof(index));
        _dispatcher = dispatcher ?? throw new ArgumentNullException(nameof(dispatcher));
    }

    public ShortlistExecutionResult Execute(BridgeRequest request, string gameVersion, IMemoryReader reader)
    {
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(reader);

        if (request.Operation != BridgeProtocol.OperationCreatePlayerShortlist
            || string.IsNullOrWhiteSpace(request.SourceRequestId)
            || request.ClubUid is not { } clubUid
            || string.IsNullOrWhiteSpace(request.ShortlistName)
            || request.ShortlistPlayerUids is not { Count: > 0 } playerUids)
        {
            return Failed(ShortlistFailure.InvalidRequest);
        }

        var source = request.SourceRequestId;
        if (!_layouts.TryResolveFromGameVersion(gameVersion, out var layout))
        {
            return Failed(ShortlistFailure.UnsupportedGameBuild);
        }

        if (!_index.HasCandidatesForGameVersion(gameVersion))
        {
            return Failed(ShortlistFailure.NoLiveScan);
        }

        if (!_index.IsFrom(source))
        {
            return Failed(ShortlistFailure.SourceRequestMismatch);
        }

        if (!_dispatcher.ShortlistsAvailable)
        {
            return Failed(ShortlistFailure.ShortlistsUnavailable);
        }

        // The managed club leads to its manager, whose shortlists these are.
        if (!_index.TryGetClub(source, clubUid, out var club)
            || !reader.TryReadUInt32(club + (ulong)layout.ObjectUidOffset, out var liveClubUid)
            || liveClubUid != clubUid)
        {
            return Failed(ShortlistFailure.ClubNotFound);
        }

        var teams = ClubTeams.Read(reader, layout, club);
        if (teams.Count == 0)
        {
            return Failed(ShortlistFailure.ClubNotFound);
        }

        if (!ClubTeams.TryReadHumanManagerIndex(reader, layout, teams, out var managerIndex, out var managerDetail))
        {
            return new ShortlistExecutionResult(false, ShortlistFailure.ManagerNotFound, null, managerDetail);
        }

        // He manages the first team, which FM's Shortlist screen names when it reads a list.
        if (!ClubTeams.TryReadDatabaseIndex(reader, teams.First(team => team.Type == 0).Address, layout, out var teamIndex))
        {
            return Failed(ShortlistFailure.ClubNotFound);
        }

        var people = new List<int>();
        var notFound = 0;
        foreach (var playerUid in playerUids)
        {
            if (_index.TryGet(source, playerUid, out var indexed) == PlayerMutationLookup.Found
                && reader.TryReadUInt32(indexed.Candidate.ObjectAddress + (ulong)layout.ObjectUidOffset, out var liveUid)
                && liveUid == playerUid
                && ClubTeams.TryReadDatabaseIndex(reader, indexed.Candidate.ObjectAddress, layout, out var personIndex))
            {
                people.Add(personIndex);
            }
            else
            {
                notFound++;
            }
        }

        if (people.Count == 0)
        {
            return Done(new ShortlistResult { Outcome = ShortlistResult.NoPlayers, NotFound = notFound });
        }

        return Fill(managerIndex, teamIndex, request.ShortlistName, people, notFound);
    }

    private ShortlistExecutionResult Fill(int manager, int team, string name, IReadOnlyList<int> people, int notFound)
    {
        ShortlistExecutionResult Stopped(string? error) =>
            new(false, ShortlistFailure.DispatchFailed, null, error);

        if (!_dispatcher.TryReadStaffShortlists(manager, out var staffBefore, out var error)
            || !_dispatcher.TryCreateShortlist(manager, name, out error)
            || !_dispatcher.TryReadStaffShortlists(manager, out var staffAfter, out error))
        {
            return Stopped(error);
        }

        // The create names no kind: FM makes a player or a staff shortlist after the shortlist
        // screen it showed last. A read that names no screen answers for staff, so a name that
        // appears there is a staff shortlist. It is deleted only while FM says it is selected
        // and empty.
        var stray = staffAfter.Names.Except(staffBefore.Names).ToArray();
        if (stray.Length > 0)
        {
            var removed = stray.Length == 1
                && staffAfter.Selected == stray[0]
                && staffAfter.SelectedCount?.StartsWith("0 ", StringComparison.Ordinal) == true
                && _dispatcher.TryDeleteSelectedShortlist(manager, out _);
            return Done(new ShortlistResult
            {
                Outcome = ShortlistResult.StaffShortlist,
                NotFound = notFound,
                StrayListLeft = !removed,
            });
        }

        // FM selects a list it creates, so the selected player shortlist is now the new, empty one.
        if (!_dispatcher.TryReadSelectedPlayerShortlist(manager, team, out var held, out error))
        {
            return Stopped(error);
        }

        if (held.Count != 0)
        {
            return Done(new ShortlistResult { Outcome = ShortlistResult.NotConfirmed, NotFound = notFound });
        }

        // FM adds a number to a name it already has, and an add names its list: one sent to a name
        // FM does not have goes to the default shortlist. So one player finds the name FM gave the
        // new list before the rest follow, and a taken name costs an older list that one player.
        string? listName = null;
        for (var attempt = 1; attempt <= MaxNameAttempts && listName is null; attempt++)
        {
            var candidate = attempt == 1 ? name : $"{name} ({attempt})";
            if (!_dispatcher.TryAddPlayers(manager, candidate, new[] { people[0] }, out error)
                || !_dispatcher.TryReadSelectedPlayerShortlist(manager, team, out held, out error))
            {
                return Stopped(error);
            }

            if (held.Count == 1 && held[0] == people[0])
            {
                listName = candidate;
            }
            else if (held.Count != 0)
            {
                // Another list was selected in FM meanwhile; the new one can no longer be read.
                return Done(new ShortlistResult { Outcome = ShortlistResult.NotConfirmed, NotFound = notFound });
            }
        }

        if (listName is null)
        {
            // The selected player shortlist is still the new, empty one.
            var removed = _dispatcher.TryDeleteSelectedShortlist(manager, out _);
            return Done(new ShortlistResult
            {
                Outcome = ShortlistResult.NameTaken,
                NotFound = notFound,
                StrayListLeft = !removed,
            });
        }

        var sent = people.ToHashSet();
        if (sent.Count > 1)
        {
            if (!_dispatcher.TryAddPlayers(manager, listName, people, out error)
                || !_dispatcher.TryReadSelectedPlayerShortlist(manager, team, out held, out error))
            {
                return Stopped(error);
            }

            // FM may still be filling a long list: read once more before calling it short.
            if (held.Count < sent.Count
                && !_dispatcher.TryReadSelectedPlayerShortlist(manager, team, out held, out error))
            {
                return Stopped(error);
            }
        }

        var onList = held.Count(sent.Contains);
        return Done(new ShortlistResult
        {
            Outcome = onList == sent.Count && held.Count == sent.Count
                ? ShortlistResult.Created
                : ShortlistResult.NotConfirmed,
            Name = listName,
            NotFound = notFound,
            OnList = onList,
        });
    }

    private static ShortlistExecutionResult Done(ShortlistResult result) => new(true, ShortlistFailure.None, result);

    private static ShortlistExecutionResult Failed(ShortlistFailure failure) => new(false, failure, null);
}
