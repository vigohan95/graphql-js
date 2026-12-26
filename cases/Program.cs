// dotnet run -c Release -- schema.graphql case1.graphql [--no-introspection] [--search-off]
using System.Text.RegularExpressions;
using HotChocolate.Execution;
using HotChocolate.Types;
using Microsoft.Extensions.DependencyInjection;

var sdl = File.ReadAllText(args[0]);
var builder = new ServiceCollection()
    .AddGraphQL()
    .AddDocumentFromString(sdl)
    // schema-first fields need some resolver before Hot Chocolate will build; only introspection runs here
    .UseField(next => next)
    .ModifyOptions(o => o.EnableSemanticIntrospection = !args.Contains("--search-off"));

// a schema-first build fails on a custom scalar it has no type for; nothing is ever serialized through these
foreach (Match scalar in Regex.Matches(sdl, @"^scalar (\w+)", RegexOptions.Multiline))
{
    builder.AddType(new AnyType(scalar.Groups[1].Value));
}

if (args.Contains("--no-introspection"))
{
    builder.DisableIntrospection();
}

var executor = await builder.BuildRequestExecutorAsync();
var result = await executor.ExecuteAsync(File.ReadAllText(args[1]));
Console.WriteLine(result.ToJson());
