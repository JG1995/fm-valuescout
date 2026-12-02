using System.Reflection;
using BepInEx.Logging;
using FmDataBridge.Shortlists;
using FmDataBridge.StaffLimits;

namespace FmDataBridge.GameActions;

/// <summary>
/// Shortlists. FM's Shortlist screen creates a list with one event on the manager and deletes the
/// selected one with another; its "Add To Shortlist" menu sends one action that names the list.
/// The reads use the manager's shortlist properties and the player search reference's person list.
/// See the FM27 shortlist actions note in the wiki.
/// </summary>
internal sealed partial class GameActionDispatcher : IShortlistDispatcher
{
    private const int PersonReferenceType = 28;
    private const int PersonSearchReferenceType = 73;
    private const uint TeamKey = 1416914273; // "Ttea"
    private const uint SearchTypeKey = 1954115685; // "type"
    private const int PlayerShortlistSearch = 0;
    private const int AddPlayersToShortlistAction = 1097488485; // ActionID.PersonAddPlayersToShortlist
    private const uint ShortlistNameKey = 1936223853; // "shnm"
    private const uint CreateShortlistEvent = 541611808; // EventFmxCreateShortlist
    private const uint DeleteShortlistConfirmedEvent = 1396205422; // EventFmxDeleteShortlistConfirmed
    private const uint HumanShortlistsProperty = 1179206262;
    private const uint HumanSelectedShortlistProperty = 809794151;
    private const uint PersonListProperty = 1886547059; // "prls"
    private const uint ShortlistDisplayNameKey = 1400140398; // DisplayString
    private const uint ShortlistCountKey = 1768773718; // CountString

    // A shortlist the bridge filled holds at most MaxShortlistPlayers; the list selected before a
    // create may be longer, and only whether it is empty matters then.
    private const int MaxListedPeople = 20_000;

    // FM applies an event on its own thread; a call returns once it has had time to.
    private static readonly TimeSpan ShortlistSettle = TimeSpan.FromMilliseconds(500);

    private ShortlistTypes? _shortlistTypes;
    private ManualLogSource? _shortlistLog;

    public bool ShortlistsAvailable => StaffLimitsAvailable && _shortlistTypes is not null;

    private void InstallShortlists(ManualLogSource log)
    {
        try
        {
            _shortlistTypes = ShortlistTypes.Resolve(_types!);
            _shortlistLog = log;
            log.LogInfo("FM shortlists are available");
        }
        catch (Exception ex)
        {
            _shortlistTypes = null;
            log.LogWarning($"FM shortlists are unavailable: {ex.Message}");
        }
    }

    public bool TryReadStaffShortlists(int humanManagerIndex, out StaffShortlists lists, out string? error)
    {
        lists = new StaffShortlists(Array.Empty<string>(), null, null);
        if (!TryReadShortlistProperties(
                _ => ManagerReference(humanManagerIndex),
                new[] { HumanShortlistsProperty, HumanSelectedShortlistProperty },
                LimitTypes.DefaultMaxItems,
                out var values,
                out error))
        {
            return false;
        }

        if (!values.TryGetValue(HumanShortlistsProperty, out var all) || all is not FmList listed)
        {
            error = "FM did not answer the shortlist read; open a game screen and retry";
            return false;
        }

        var selected = values.TryGetValue(HumanSelectedShortlistProperty, out var chosen) ? chosen as FmRecord : null;
        lists = new StaffShortlists(
            listed.Items
                .Select(item => (item as FmRecord)?.Get<FmText>(ShortlistDisplayNameKey)?.Value)
                .OfType<string>()
                .ToArray(),
            selected?.Get<FmText>(ShortlistDisplayNameKey)?.Value,
            selected?.Get<FmText>(ShortlistCountKey)?.Value);
        Trace($"FM lists {lists.Names.Count} staff shortlists; the selected one shows \"{lists.SelectedCount}\"");
        return true;
    }

    public bool TryReadSelectedPlayerShortlist(int humanManagerIndex, int teamIndex, out IReadOnlyList<int> personIndexes, out string? error)
    {
        personIndexes = Array.Empty<int>();
        if (!TryReadShortlistProperties(
                _ => PlayerSearchReference(humanManagerIndex, teamIndex),
                new[] { PersonListProperty },
                MaxListedPeople,
                out var values,
                out error))
        {
            return false;
        }

        if (!values.TryGetValue(PersonListProperty, out var value) || value is not FmList people)
        {
            error = "FM did not answer the shortlist read; open a game screen and retry";
            return false;
        }

        var listed = people.Items
            .OfType<FmReference>()
            .Where(person => person.DatabaseReference >> 24 == PersonTable)
            .Select(person => person.DatabaseReference & 0xFFFFFF)
            .ToArray();
        Trace(
            $"the selected player shortlist holds {listed.Length} people"
            + $" ({people.Items.Count + people.Unread} entries from FM for team {teamIndex})");

        // An entry that is not a readable person must not pass for a shorter list: the request
        // would then take a filled list for an empty one.
        if (people.Unread > 0 || listed.Length != people.Items.Count)
        {
            error = "FM sent shortlist entries the plugin could not read";
            return false;
        }

        personIndexes = listed;
        return true;
    }

    public bool TryCreateShortlist(int humanManagerIndex, string name, out string? error)
    {
        Trace($"creating \"{name}\"");
        return TrySendShortlistEvent(
            subsystem => _types!.SendEvent.Invoke(subsystem, new[]
            {
                (object)CreateShortlistEvent,
                ManagerReference(humanManagerIndex),
                _shortlistTypes!.Text(name),
            }),
            ShortlistSettle,
            out error);
    }

    public bool TryAddPlayers(int humanManagerIndex, string listName, IReadOnlyList<int> personIndexes, out string? error)
    {
        Trace($"adding {personIndexes.Count} players to \"{listName}\"");
        return TrySendShortlistEvent(
            subsystem =>
            {
                var types = _types!;
                var reference = types.NewActionReference(new[]
                {
                    (ReferenceTypeKey, ActionReferenceType),
                    (ActionKey, AddPlayersToShortlistAction),
                });
                var data = types.NewRecord(new (uint, object)[]
                {
                    (HumanManagerKey, Dref(types, PersonTable, humanManagerIndex)),
                    (DrefListKey, types.NewList(personIndexes.Select(person => Dref(types, PersonTable, person)))),
                    (ShortlistNameKey, _shortlistTypes!.Text(listName)),
                });
                types.SendEvent.Invoke(subsystem, new object[] { DoActionEvent, reference, data });
            },
            // A long list takes FM longer to fill before a read shows all of it.
            ShortlistSettle + TimeSpan.FromMilliseconds(personIndexes.Count / 2.0),
            out error);
    }

    public bool TryDeleteSelectedShortlist(int humanManagerIndex, out string? error)
    {
        Trace("deleting the selected shortlist");
        return TrySendShortlistEvent(
            subsystem => _types!.SendEvent.Invoke(subsystem, new[]
            {
                (object)DeleteShortlistConfirmedEvent,
                ManagerReference(humanManagerIndex),
                _staffTypes!.Null(),
            }),
            ShortlistSettle,
            out error);
    }

    /// <summary>One line per step in the plugin log, so a failed request says where it went wrong.</summary>
    private void Trace(string message) => _shortlistLog?.LogInfo($"Shortlist: {message}");

    private bool TrySendShortlistEvent(Action<object> send, TimeSpan settle, out string? error)
    {
        if (!ShortlistsAvailable)
        {
            error = "FM's shortlists are unavailable in this game build";
            return false;
        }

        var work = new Work();
        work.Then(TimeSpan.Zero, send);
        work.Then(settle, _ => { });
        return Run(work, "shortlist change", out error, settle);
    }

    private bool TryReadShortlistProperties(
        Func<int, object> reference,
        IReadOnlyList<uint> properties,
        int maxItems,
        out IReadOnlyDictionary<uint, FmValue> values,
        out string? error)
    {
        values = new Dictionary<uint, FmValue>();
        if (!ShortlistsAvailable)
        {
            error = "FM's shortlists are unavailable in this game build";
            return false;
        }

        var work = new Work();
        var read = AddChannelRead(
            work,
            properties.Select(property => (0, property)).ToArray(),
            reference,
            TimeSpan.Zero,
            maxItems);
        if (!Run(work, "shortlist read", out error, ChannelReadLongest))
        {
            return false;
        }

        values = read.Values().ToDictionary(entry => entry.Key.Property, entry => entry.Value);
        return true;
    }

    /// <summary>The manager, named as FM's screens name a person, with the session Guid when it is known.</summary>
    private object ManagerReference(int humanManagerIndex) =>
        _shortlistTypes!.NewPersonReference(_types!, SessionPairs(
            PersonReferenceType,
            (DrefKey, (int)((PersonTable << 24) | (uint)humanManagerIndex))));

    /// <summary>
    /// The manager's player shortlist search, named as FM's Shortlist screen names it: its person
    /// list is the selected player shortlist. Without the team FM keeps answering with what the
    /// list held when the reference was first read, so a list just filled read as empty.
    /// </summary>
    private object PlayerSearchReference(int humanManagerIndex, int teamIndex) =>
        _shortlistTypes!.NewPersonSearchReference(_types!, SessionPairs(
            PersonSearchReferenceType,
            (HumanManagerKey, (int)((PersonTable << 24) | (uint)humanManagerIndex)),
            (TeamKey, (int)((TeamTable << 24) | (uint)teamIndex)),
            (SearchTypeKey, PlayerShortlistSearch)));

    private List<(uint Id, int Value)> SessionPairs(int referenceType, params (uint Id, int Value)[] rest)
    {
        var pairs = new List<(uint Id, int Value)> { (ReferenceTypeKey, referenceType) };
        var guid = Volatile.Read(ref _sessionGuid);
        if (guid != 0)
        {
            pairs.Add((GuidKey, guid));
        }

        pairs.AddRange(rest);
        return pairs;
    }

    /// <summary>The person and person search references, and FM's text value.</summary>
    private sealed class ShortlistTypes
    {
        private ConstructorInfo _personReference = null!;
        private ConstructorInfo _personSearchReference = null!;
        private MethodInfo _createText = null!;

        public static ShortlistTypes Resolve(FmTypes types)
        {
            var typedValue = FmTypes.Find("SI.Core", "SI.Core.TypedValue");
            return new ShortlistTypes
            {
                _personReference = FmTypes.Member(
                    FmTypes.Find("FM.UI", "FM.UI.PersonReference").GetConstructor(new[] { types.PairListType }),
                    "PersonReference(List<Pair>)"),
                _personSearchReference = FmTypes.Member(
                    FmTypes.Find("FM.UI", "FM.UI.PersonSearchReference").GetConstructor(new[] { types.PairListType }),
                    "PersonSearchReference(List<Pair>)"),
                _createText = FmTypes.Member(
                    typedValue.GetMethod("Create", new[] { typeof(string) }),
                    "TypedValue.Create(string)"),
            };
        }

        public object Text(string value) => _createText.Invoke(null, new object[] { value })!;

        public object NewPersonReference(FmTypes types, IEnumerable<(uint Id, int Value)> pairs) =>
            _personReference.Invoke(new[] { types.NewPairList(pairs) });

        public object NewPersonSearchReference(FmTypes types, IEnumerable<(uint Id, int Value)> pairs) =>
            _personSearchReference.Invoke(new[] { types.NewPairList(pairs) });
    }
}
